package run.plansays.watch

import android.content.ContentResolver
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.util.Log
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.OutputStream
import java.net.URI
import java.net.URISyntaxException

private const val READ_AGAIN_TIMES = 5
private const val READ_AGAIN_MS = 500L

// The file a save may hand out: an existing regular file inside `caches`, once links are resolved
internal fun sharedFile(path: String?, caches: File): File? {
    if (path == null) return null
    val file = if (path.contains("://")) {
        val address = try {
            URI(path)
        } catch (_: URISyntaxException) {
            return null
        }
        if (address.scheme != "file" || !address.authority.isNullOrEmpty()) return null
        File(address.path)
    } else {
        File(path)
    }
    val resolved = file.canonicalFile
    return resolved.takeIf { it.isFile && it.path.startsWith(caches.canonicalPath + File.separator) }
}

internal class IncompleteFileException : IOException("The saved file is not as long as the export")

// One save at a time: the dialog, then the copy in the background. Its messages name no path
internal class SaveFile(private val inBackground: (() -> Unit) -> Unit) {
    sealed interface Answer {
        // Once the dialog has closed and what was picked is written
        class Closed(val completed: Boolean) : Answer
        class Failed(val message: String) : Answer
    }

    // Where the runner saves it. The dialog has made an empty file there, or they picked an old one
    interface Target {
        fun open(): OutputStream
        fun holds(bytes: Long): Boolean
        fun isEmpty(): Boolean
        fun delete()
    }

    private class Waiting(val source: File, val answer: (Answer) -> Unit) {
        var picked = false
    }

    private var waiting: Waiting? = null

    @Synchronized
    fun start(source: File, openDialog: () -> Unit, answer: (Answer) -> Unit) {
        if (waiting != null) return answer(Answer.Failed("A file is already being saved"))
        waiting = Waiting(source, answer)
        try {
            openDialog()
        } catch (e: RuntimeException) {
            finish(Answer.Failed("The save dialog could not open (${e.javaClass.simpleName})"))
        }
    }

    // target: null when the dialog was closed. Android also gives the answer of a dialog that outlived
    // the app that opened it: nobody waits for that one
    @Synchronized
    fun picked(target: Target?) {
        val save = waiting?.takeIf { !it.picked }
        when {
            target == null -> if (save != null) finish(Answer.Closed(completed = false))
            save == null -> inBackground { discard(target, opened = false) }
            else -> {
                save.picked = true
                inBackground { finish(copy(save.source, target)) }
            }
        }
    }

    private fun copy(source: File, target: Target): Answer {
        var opened = false
        var written = false
        return try {
            source.inputStream().use { from ->
                target.open().use { to ->
                    opened = true
                    from.copyTo(to)
                }
            }
            written = true
            // Some providers say nothing about a full disk
            if (!target.holds(source.length())) throw IncompleteFileException()
            Answer.Closed(completed = true)
        } catch (e: Exception) {
            // One that is written but could not be checked may be whole
            if (!written || e is IncompleteFileException) discard(target, opened)
            Answer.Failed("The file could not be saved (${e.javaClass.simpleName})")
        }
    }

    // An old file that was never opened is still whole
    private fun discard(target: Target, opened: Boolean) {
        try {
            if (opened || target.isEmpty()) target.delete()
        } catch (e: Exception) {
            Log.w("SaveFile", "Could not delete an unfinished file (${e.javaClass.simpleName})")
        }
    }

    @Synchronized
    private fun finish(answer: Answer) {
        val done = waiting ?: return
        waiting = null
        done.answer(answer)
    }
}

// size: what the provider reports, null when it doesn't know. It may still be taking in what was written,
// or know the size of the old file only: then what the file gives back counts
internal fun isWhole(bytes: Long, size: Long?, length: () -> Long) = size == bytes || length() == bytes

// A provider may open an old file without emptying it, and the end of a longer one would stay
internal fun emptied(stream: OutputStream): OutputStream {
    try {
        (stream as? FileOutputStream)?.channel?.truncate(0)
    } catch (_: IOException) {
        // A pipe has nothing to empty. If the end of the old file does stay, the check finds it
    }
    return stream
}

internal class PickedDocument(private val resolver: ContentResolver, private val uri: Uri) : SaveFile.Target {
    override fun open(): OutputStream =
        emptied(resolver.openOutputStream(uri, "wt") ?: throw IOException("The provider gave no file"))

    override fun holds(bytes: Long): Boolean {
        repeat(READ_AGAIN_TIMES) {
            if (isWhole(bytes, size(), ::length)) return true
            Thread.sleep(READ_AGAIN_MS)
        }
        return false
    }

    override fun isEmpty() = length() == 0L

    override fun delete() {
        DocumentsContract.deleteDocument(resolver, uri)
    }

    private fun size(): Long? =
        resolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use {
            if (it.moveToFirst() && !it.isNull(0)) it.getLong(0) else null
        }

    private fun length(): Long {
        val content = resolver.openInputStream(uri) ?: throw IOException("The provider gave no content")
        return content.use { from ->
            val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
            generateSequence { from.read(buffer).takeIf { it >= 0 } }.sumOf { it.toLong() }
        }
    }
}
