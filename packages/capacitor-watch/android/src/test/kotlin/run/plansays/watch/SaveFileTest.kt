package run.plansays.watch

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.OutputStream
import java.io.RandomAccessFile
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import run.plansays.watch.SaveFile.Answer

class SaveFileTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val answers = mutableListOf<String>()
    private val work = mutableListOf<() -> Unit>()
    private var opened = 0
    private val save = SaveFile { work += it }
    private val bytes = ByteArray(200_000) { it.toByte() }

    private fun source() = File(folder.root, "plan.json").apply { writeBytes(bytes) }

    private fun start(source: File = source(), open: () -> Unit = { opened++ }) = save.start(source, open) {
        answers += when (it) {
            is Answer.Closed -> "completed: ${it.completed}"
            is Answer.Failed -> "failed: ${it.message}"
        }
    }

    private fun runWork() = work.toList().also { work.clear() }.forEach { it() }

    private open inner class Target : SaveFile.Target {
        val written = ByteArrayOutputStream()
        var closed = false
        var deleted = false

        override fun open(): OutputStream = object : OutputStream() {
            override fun write(b: Int) = written.write(b)
            override fun write(b: ByteArray, off: Int, len: Int) = this@Target.write(b, off, len)
            override fun close() = this@Target.close()
        }

        open fun write(b: ByteArray, off: Int, len: Int) = written.write(b, off, len)

        open fun close() {
            closed = true
        }

        override fun holds(bytes: Long) = written.size().toLong() == bytes

        override fun isEmpty() = written.size() == 0

        override fun delete() {
            deleted = true
        }
    }

    @Test
    fun `a closed dialog is not completed and writes nothing`() {
        start()
        assertEquals(1, opened)
        assertEquals(emptyList<String>(), answers)
        save.picked(null)
        assertEquals(listOf("completed: false"), answers)
        assertTrue(work.isEmpty())
    }

    @Test
    fun `is completed only once every byte is written and the file is closed`() {
        val target = object : Target() {
            override fun close() {
                assertEquals(bytes.size, written.size())
                assertEquals(emptyList<String>(), answers)
                super.close()
            }
        }
        start()
        save.picked(target)
        assertEquals(emptyList<String>(), answers)
        runWork()
        assertEquals(listOf("completed: true"), answers)
        assertTrue(target.closed)
        assertFalse(target.deleted)
        assertArrayEquals(bytes, target.written.toByteArray())
    }

    private fun assertFails(target: Target, source: File = source(), error: String) {
        answers.clear()
        start(source)
        save.picked(target)
        runWork()
        assertEquals(listOf("failed: The file could not be saved ($error)"), answers)
        assertTrue(target.deleted)
    }

    @Test
    fun `a write that fails fails the save and deletes the new file`() {
        assertFails(
            object : Target() {
                override fun write(b: ByteArray, off: Int, len: Int) = throw IOException("/secret/path is full")
            },
            error = "IOException",
        )
    }

    @Test
    fun `a file that fails only when it closes is deleted too`() {
        assertFails(
            object : Target() {
                override fun close() = throw IOException("No space left")
            },
            error = "IOException",
        )
    }

    @Test
    fun `a file that cannot be opened is deleted too`() {
        assertFails(
            object : Target() {
                override fun open(): OutputStream = throw SecurityException("no access")
            },
            error = "SecurityException",
        )
    }

    @Test
    fun `a file that ended up shorter fails the save`() {
        assertFails(
            object : Target() {
                override fun write(b: ByteArray, off: Int, len: Int) = super.write(b, off, len / 2)
            },
            error = "IncompleteFileException",
        )
    }

    @Test
    fun `a whole file that cannot be checked fails the save, but stays`() {
        val target = object : Target() {
            override fun holds(bytes: Long): Boolean = throw SecurityException("no access")
        }
        start()
        save.picked(target)
        runWork()
        assertEquals(listOf("failed: The file could not be saved (SecurityException)"), answers)
        assertArrayEquals(bytes, target.written.toByteArray())
        assertFalse(target.deleted)
    }

    @Test
    fun `a file of another size than reported is whole when its content is`() {
        assertTrue(isWhole(100, size = 100) { throw AssertionError("not needed") })
        assertTrue("longer reported", isWhole(100, size = 150) { 100 })
        assertTrue("shorter reported", isWhole(100, size = 0) { 100 })
        assertTrue("size unknown", isWhole(100, size = null) { 100 })
    }

    @Test
    fun `a file with the end of an older one is not whole`() {
        assertFalse(isWhole(100, size = 150) { 150 })
    }

    @Test
    fun `a file of unknown size is not whole when its content is not`() {
        assertFalse(isWhole(100, size = null) { 60 })
        assertFalse(isWhole(100, size = null) { 150 })
    }

    @Test
    fun `a file that cannot be read back is not taken for whole`() {
        for (size in listOf(null, 0L, 150L)) {
            assertThrows(IOException::class.java) { isWhole(100, size) { throw IOException() } }
        }
    }

    @Test
    fun `nothing stays of an older, longer file that was opened without emptying it`() {
        val older = File(folder.root, "older.json").apply { writeBytes(ByteArray(500) { 1 }) }
        RandomAccessFile(older, "rw").use { file ->
            emptied(FileOutputStream(file.fd)).write(byteArrayOf(7, 8))
        }
        assertArrayEquals(byteArrayOf(7, 8), older.readBytes())
    }

    @Test
    fun `an export that is gone meanwhile fails the save`() {
        assertFails(Target(), File(folder.root, "gone.json"), "FileNotFoundException")
    }

    @Test
    fun `a file that cannot be deleted either still answers`() {
        start()
        save.picked(object : Target() {
            override fun close() = throw IOException()
            override fun delete() = throw UnsupportedOperationException()
        })
        runWork()
        assertEquals(listOf("failed: The file could not be saved (IOException)"), answers)
    }

    @Test
    fun `a dialog that cannot open fails the save, and the next one works`() {
        start { throw IllegalStateException("no app") }
        assertEquals(listOf("failed: The save dialog could not open (IllegalStateException)"), answers)
        start()
        save.picked(null)
        assertEquals("completed: false", answers.last())
    }

    @Test
    fun `a second save is refused until the first one has ended`() {
        start()
        start()
        assertEquals(listOf("failed: A file is already being saved"), answers)
        val target = Target()
        save.picked(target)
        start()
        assertEquals(1, opened)
        runWork()
        assertEquals(listOf("failed: A file is already being saved", "completed: true"), answers.drop(1))
        start()
        assertEquals(2, opened)
    }

    @Test
    fun `a file that is not new and could not be opened stays`() {
        val target = object : Target() {
            override fun open(): OutputStream = throw SecurityException("no access")
            override fun isEmpty() = false
        }
        start()
        save.picked(target)
        runWork()
        assertEquals(listOf("failed: The file could not be saved (SecurityException)"), answers)
        assertFalse(target.deleted)
    }

    @Test
    fun `an answer nobody waits for writes nothing, and leaves no empty file`() {
        val made = Target()
        save.picked(made)
        val older = object : Target() {
            override fun isEmpty() = false
        }
        save.picked(older)
        save.picked(null)
        runWork()
        assertEquals(0, made.written.size())
        assertTrue(made.deleted)
        assertEquals(0, older.written.size())
        assertFalse(older.deleted)
        assertEquals(emptyList<String>(), answers)
    }
}
