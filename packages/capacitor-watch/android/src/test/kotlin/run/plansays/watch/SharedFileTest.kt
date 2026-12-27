package run.plansays.watch

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class SharedFileTest {
    @get:Rule
    val folder = TemporaryFolder()
    private lateinit var caches: File

    @Before
    fun makeCaches() {
        caches = folder.newFolder("caches")
    }

    private fun write(path: String, base: File = caches) = File(base, path).apply {
        parentFile!!.mkdirs()
        writeText("{}")
    }

    @Test
    fun `accepts an existing file in the caches`() {
        val file = write("plansays-export/my plan.json")
        assertEquals("my plan.json", sharedFile("file://${file.path.replace(" ", "%20")}", caches)?.name)
        assertNotNull(sharedFile(file.path, caches))
    }

    @Test
    fun `accepts a file when the caches are reached through a link`() {
        val file = write("a.json")
        val link = File(folder.root, "link")
        Files.createSymbolicLink(link.toPath(), caches.toPath())
        assertNotNull(sharedFile("file://$file", link))
        assertNotNull(sharedFile("file://$link/a.json", caches))
    }

    @Test
    fun `refuses a missing file, a folder and no path`() {
        write("folder/a.json")
        for (path in listOf("$caches/nope.json", "$caches/folder", "$caches", "")) {
            assertNull(path, sharedFile(path, caches))
        }
        assertNull(sharedFile(null, caches))
    }

    @Test
    fun `refuses a path that climbs out of the caches`() {
        write("outside.json", folder.root)
        assertNull(sharedFile("$caches/../outside.json", caches))
        assertNull(sharedFile("file://$caches/../outside.json", caches))
        assertNull(sharedFile("file://$caches/%2e%2e/outside.json", caches))
    }

    @Test
    fun `refuses a sibling folder with the same prefix`() {
        val file = write("a.json", folder.newFolder("caches-other"))
        assertNull(sharedFile(file.path, caches))
    }

    @Test
    fun `refuses a link that points outside the caches`() {
        val outside = write("secret.json", folder.root)
        val link = File(caches, "link.json")
        Files.createSymbolicLink(link.toPath(), outside.toPath())
        assertNull(sharedFile("file://$link", caches))
    }

    @Test
    fun `refuses any other address`() {
        val file = write("a.json")
        for (path in listOf("https://example.com$file", "content://media$file", "file://host$file", "file://%zz")) {
            assertNull(path, sharedFile(path, caches))
        }
    }
}
