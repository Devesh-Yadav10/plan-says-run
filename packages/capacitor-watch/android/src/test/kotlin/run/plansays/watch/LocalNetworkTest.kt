package run.plansays.watch

import java.net.InetAddress
import java.net.SocketException
import java.net.UnknownHostException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import run.plansays.watch.LocalNetwork.Access
import run.plansays.watch.LocalNetwork.Path

private const val ANDROID_16 = 36
private const val ANDROID_17 = 37

class LocalNetworkTest {
    private val looked = mutableListOf<String>()
    private val names = mapOf(
        "nas.example.com" to listOf("192.168.1.20"),
        "run.example.com" to listOf("203.0.113.7", "2001:db8::7"),
        "both.example.com" to listOf("203.0.113.7", "192.168.1.20"),
        "localhost" to listOf("127.0.0.1", "::1"),
    )

    private fun network(sdk: Int = ANDROID_17, path: Path? = Path(overTunnel = false, onLink = false)) =
        LocalNetwork(sdk, ::lookUp, { path })

    private fun lookUp(host: String): List<InetAddress> {
        looked += host
        // An address is no lookup
        if (host.contains(':') || host.matches(Regex("[0-9.]+"))) return listOf(InetAddress.getByName(host))
        return names[host]?.map(InetAddress::getByName) ?: throw UnknownHostException(host)
    }

    private fun LocalNetwork.accessTo(host: String) = access("https://$host:8443", isAllowed = false)

    @Test
    fun `needs the runner for an address of a home network`() {
        for (host in listOf(
            "10.0.0.1", "10.255.255.255",
            "172.16.0.1", "172.31.255.255",
            "192.168.0.1", "192.168.255.255",
            "169.254.0.1", "169.254.255.255",
            "100.64.0.1", "100.127.255.255",
            "[fe80::1]", "[febf::1]",
            "[fd00::1]", "[fc00::1]",
            "[::ffff:192.168.1.20]",
        )) assertEquals(host, null, network().accessTo(host))
    }

    @Test
    fun `needs nothing for a public address or the phone itself`() {
        for (host in listOf(
            "9.255.255.255", "11.0.0.0",
            "172.15.255.255", "172.32.0.0",
            "192.167.255.255", "192.169.0.0",
            "169.253.255.255", "169.255.0.0",
            "100.63.255.255", "100.128.0.0",
            "203.0.113.7", "[2001:db8::7]", "[fec0::1]",
            "127.0.0.1", "[::1]",
        )) assertEquals(host, Access.NOT_NEEDED, network().accessTo(host))
    }

    @Test
    fun `follows a name to its addresses, and one at home is enough`() {
        assertEquals(null, network().accessTo("nas.example.com"))
        assertEquals(null, network().accessTo("both.example.com"))
        assertEquals(Access.NOT_NEEDED, network().accessTo("run.example.com"))
        assertEquals(Access.NOT_NEEDED, network().accessTo("localhost"))
        assertEquals(listOf("nas.example.com", "both.example.com", "run.example.com", "localhost"), looked)
    }

    @Test
    fun `needs nothing for a name that leads nowhere`() {
        assertEquals(Access.NOT_NEEDED, network().accessTo("gone.example.com"))
    }

    // Android looks it up in the home network, which it only does once allowed
    @Test
    fun `needs the runner for a local name, without looking it up`() {
        for (host in listOf("nas.local", "NAS.Local", "nas.local.")) assertEquals(host, null, network().accessTo(host))
        assertEquals(emptyList<String>(), looked)
        assertEquals(Access.NOT_NEEDED, network().accessTo("local"))
    }

    @Test
    fun `needs nothing for a private address behind a VPN`() {
        val vpn = network(path = Path(overTunnel = true, onLink = false))
        for (host in listOf("100.101.102.103", "[fd7a:115c:a1e0::1]", "192.168.1.20")) {
            assertEquals(host, Access.NOT_NEEDED, vpn.accessTo(host))
        }
    }

    @Test
    fun `needs the runner for a public IPv6 address in the network the phone is in`() {
        val atHome = network(path = Path(overTunnel = false, onLink = true))
        assertEquals(null, atHome.accessTo("[2001:db8::7]"))
        assertEquals(Access.NOT_NEEDED, atHome.accessTo("203.0.113.7"))
    }

    @Test
    fun `goes by the address alone when the phone has no way there`() {
        assertEquals(null, network(path = null).accessTo("192.168.1.20"))
        assertEquals(Access.NOT_NEEDED, network(path = null).accessTo("[2001:db8::7]"))
    }

    @Test
    fun `knows no way there when the phone's networks can't be read`() {
        val address = InetAddress.getByName("127.0.0.1")
        assertEquals(null, findPath(address) { throw SocketException("no") })
    }

    @Test
    fun `looks nothing up before Android 17, nor once allowed`() {
        assertEquals(Access.NOT_NEEDED, network(ANDROID_16).accessTo("nas.example.com"))
        assertEquals(Access.NOT_NEEDED, network(ANDROID_16).accessTo("nas.local"))
        assertEquals(Access.GRANTED, network().access("https://nas.example.com", isAllowed = true))
        assertEquals(emptyList<String>(), looked)
    }

    @Test
    fun `gives up on a name that gets no answer`() {
        val never = CountDownLatch(1)
        val stuck = LocalNetwork(ANDROID_17, { never.await(); emptyList() }, { null }, limitMs = 50)
        val start = System.nanoTime()
        assertEquals(Access.NOT_NEEDED, stuck.accessTo("nas.example.com"))
        assertTrue(TimeUnit.NANOSECONDS.toSeconds(System.nanoTime() - start) < 5)
        never.countDown()
    }

    @Test
    fun `passes on any other failure`() {
        val broken = LocalNetwork(ANDROID_17, { throw SecurityException("no") }, { null })
        assertThrows(SecurityException::class.java) { broken.accessTo("nas.example.com") }
    }

    @Test
    fun `knows which addresses share a prefix`() {
        fun shares(a: String, b: String, length: Int) =
            sharesPrefix(InetAddress.getByName(a), InetAddress.getByName(b), length)
        assertTrue(shares("2001:db8:0:1::7", "2001:db8:0:1:aaaa::1", 64))
        assertTrue(!shares("2001:db8:0:1::7", "2001:db8:0:2::7", 64))
        assertTrue(shares("2001:db8:0:2::7", "2001:db8:0:3::7", 63))
        assertTrue(shares("2001:db8::7", "2001:db8::7", 128))
        assertTrue(!shares("2001:db8::7", "2001:db8::6", 128))
        assertTrue(!shares("192.168.1.20", "2001:db8::7", 1))
        // A prefix that says nothing
        assertTrue(!shares("2001:db8::7", "2001:db8::7", 0))
    }
}
