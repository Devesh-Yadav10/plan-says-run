package run.plansays.watch

import android.os.ParcelFileDescriptor
import android.os.ParcelFileDescriptor.AutoCloseInputStream
import android.os.ParcelFileDescriptor.AutoCloseOutputStream
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

// The streams that Android's providers give
@RunWith(AndroidJUnit4::class)
class EmptiedTest {
    @Test
    fun nothingStaysOfAnOlderLongerFile() {
        val file = File(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir, "older.json")
        file.writeText("older and longer")
        val opened = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_WRITE)
        emptied(AutoCloseOutputStream(opened)).use { it.write("new".toByteArray()) }
        assertEquals("new", file.readText())
        file.delete()
    }

    @Test
    fun aPipeStillTakesTheFile() {
        val (from, to) = ParcelFileDescriptor.createPipe()
        emptied(AutoCloseOutputStream(to)).use { it.write("new".toByteArray()) }
        assertEquals("new", AutoCloseInputStream(from).use { it.readBytes() }.decodeToString())
    }
}
