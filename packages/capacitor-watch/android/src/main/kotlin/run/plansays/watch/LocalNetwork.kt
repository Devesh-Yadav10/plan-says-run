package run.plansays.watch

import android.os.Build
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.SocketException
import java.net.URL
import java.net.UnknownHostException
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import kotlin.concurrent.thread

private const val LOOKUP_LIMIT_MS = 5000L

// Whether Android lets the app reach a server only once the runner allows devices nearby. Android's rule:
// https://developer.android.com/privacy-and-security/local-network-definition
internal class LocalNetwork(
    private val sdk: Int = Build.VERSION.SDK_INT,
    private val lookUp: (String) -> List<InetAddress> = { InetAddress.getAllByName(it).toList() },
    private val pathTo: (InetAddress) -> Path? = ::findPath,
    private val limitMs: Long = LOOKUP_LIMIT_MS,
) {
    // As the page knows them
    enum class Access(val code: String) { NOT_NEEDED("notNeeded"), GRANTED("granted"), DENIED("denied") }

    // How the phone gets to an address. overTunnel: through a point-to-point link, as a VPN has, which
    // the rule leaves out; onLink: the address is in the network the phone itself is in
    class Path(val overTunnel: Boolean, val onLink: Boolean)

    // null when the runner has to be asked. Looks the host up, so never on the main thread
    fun access(url: String, isAllowed: Boolean): Access? = when {
        isAllowed -> Access.GRANTED
        sdk < Build.VERSION_CODES.CINNAMON_BUN -> Access.NOT_NEEDED
        isLocal(URL(url).host.removeSurrounding("[", "]")) -> null
        else -> Access.NOT_NEEDED
    }

    // Android looks up a .local name in the home network, which it doesn't do before the runner allows it
    private fun isLocal(host: String) =
        host.removeSuffix(".").endsWith(".local", ignoreCase = true) || addressesOf(host).any(::isLocal)

    // None for a name that is unknown or gets no answer in time: the server can't be reached then
    private fun addressesOf(host: String): List<InetAddress> {
        val lookup = FutureTask { lookUp(host) }
        // A lookup can't be stopped, so one that hangs is left behind
        thread(isDaemon = true) { lookup.run() }
        return try {
            lookup.get(limitMs, TimeUnit.MILLISECONDS)
        } catch (_: TimeoutException) {
            emptyList()
        } catch (e: ExecutionException) {
            if (e.cause is UnknownHostException) emptyList() else throw e.cause ?: e
        }
    }

    private fun isLocal(address: InetAddress): Boolean {
        if (address.isLoopbackAddress) return false
        val path = pathTo(address)
        if (path?.overTunnel == true) return false
        return isPrivate(address) || (address is Inet6Address && path?.onLink == true)
    }
}

private fun isPrivate(address: InetAddress): Boolean {
    val (first, second) = address.address.map { it.toInt() and 0xff }
    return address.isLinkLocalAddress || when (address) {
        // 10.0.0.0/8, 172.16.0.0/12 and 192.168.0.0/16, then 100.64.0.0/10
        is Inet4Address -> address.isSiteLocalAddress || (first == 100 && second in 64..127)
        // fc00::/7
        else -> first and 0xfe == 0xfc
    }
}

// Connecting a datagram socket sends nothing: Android only chooses the way. null when there is none,
// or the phone's networks can't be read
internal fun findPath(
    address: InetAddress,
    networkOf: (InetAddress) -> NetworkInterface? = NetworkInterface::getByInetAddress,
): LocalNetwork.Path? = try {
    val own = DatagramSocket().use {
        it.connect(InetSocketAddress(address, 443))
        it.localAddress
    }
    networkOf(own)?.let { network ->
        LocalNetwork.Path(
            overTunnel = network.isPointToPoint,
            onLink = network.interfaceAddresses.any { sharesPrefix(it.address, address, it.networkPrefixLength.toInt()) },
        )
    }
} catch (_: SocketException) {
    null
}

internal fun sharesPrefix(one: InetAddress, other: InetAddress, length: Int): Boolean {
    val (a, b) = one.address to other.address
    if (a.size != b.size || length <= 0) return false
    return (0 until length).all { bit ->
        val mask = 0x80 shr (bit % 8)
        (a[bit / 8].toInt() and mask) == (b[bit / 8].toInt() and mask)
    }
}
