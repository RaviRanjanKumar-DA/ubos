package app.ubos.mobile

import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL

class ApiError(val status: Int, val code: String, message: String) : Exception(message)

object Api {
    /** The hosted UBOS. Self-hosted organizations and test servers change it on the sign-in screen. */
    const val LIVE = "https://api.ubos.in"

    private fun text(c: HttpURLConnection): String {
        val status = c.responseCode
        val stream = if (status < 400) c.inputStream else c.errorStream
        val out = ByteArrayOutputStream()
        stream?.use { it.copyTo(out) }
        val text = out.toString("UTF-8")
        if (status >= 400) {
            val json = try { JSONObject(text) } catch (_: Exception) { JSONObject() }
            throw ApiError(status, json.optString("code", "HTTP_$status"), json.optString("message", "The server answered $status"))
        }
        return text
    }

    private fun read(c: HttpURLConnection): JSONObject {
        val text = text(c)
        return try { if (text.isBlank()) JSONObject() else JSONObject(text) } catch (_: Exception) { JSONObject() }
    }

    /** GET for endpoints that answer with a list. */
    fun array(server: String, path: String, token: String?): JSONArray = again { arrayOnce(server, path, token) }

    /** Mobile networks drop a request now and then. Reading is safe to repeat, so it is tried once more; sending is not. */
    private fun <T> again(fn: () -> T): T = try { fn() } catch (_: java.io.IOException) { Thread.sleep(700); fn() }

    private fun arrayOnce(server: String, path: String, token: String?): JSONArray {
        val c = open(server.trimEnd('/') + path, "GET", token)
        try { val t = text(c); return try { JSONArray(t) } catch (_: Exception) { JSONArray() } } finally { c.disconnect() }
    }

    private fun open(url: String, method: String, token: String?, headers: Map<String, String> = emptyMap()): HttpURLConnection =
        (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 15_000
            readTimeout = 30_000
            if (token != null) setRequestProperty("Authorization", "Device $token")
            headers.forEach { (k, v) -> setRequestProperty(k, v) }
        }

    private fun webHeaders(org: String, bearer: String?, workspace: String?) = buildMap { put("X-Tenant", org); if (bearer != null) put("Authorization", "Bearer $bearer"); if (workspace != null) put("X-Workspace", workspace) }

    /** The website's API, for answers that are a list. */
    fun webList(server: String, org: String, path: String, bearer: String, workspace: String?): JSONArray = again {
        val c = open(server.trimEnd('/') + path, "GET", null, webHeaders(org, bearer, workspace))
        try { val t = text(c); try { JSONArray(t) } catch (_: Exception) { JSONArray() } } finally { c.disconnect() }
    }

    /** Asks for a website session: the answer and the cookies that go with it. */
    fun signIn(server: String, path: String, token: String): Pair<JSONObject, List<String>> {
        val c = open(server.trimEnd('/') + path, "POST", token, mapOf("User-Agent" to "Mozilla/5.0 (Linux; Android ${android.os.Build.VERSION.RELEASE}) ${Web.AGENT}"))
        try {
            c.doOutput = true; c.setFixedLengthStreamingMode(0); c.outputStream.close()
            val j = read(c)
            return j to c.headerFields.filterKeys { it.equals("Set-Cookie", true) }.values.flatten()
        } finally { c.disconnect() }
    }

    /** The website's API (sign-in): the organization goes in X-Tenant, a signed-in session as a Bearer token. */
    fun web(server: String, org: String, path: String, method: String, bearer: String? = null, body: JSONObject? = null, workspace: String? = null): JSONObject {
        val h = webHeaders(org, bearer, workspace)
        val c = open(server.trimEnd('/') + path, method, null, h)
        try {
            if (body != null) {
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json")
                c.outputStream.use { it.write(body.toString().toByteArray()) }
            }
            return read(c)
        } finally { c.disconnect() }
    }

    fun json(server: String, path: String, method: String, token: String?, body: JSONObject? = null, workspace: String? = null): JSONObject =
        if (method == "GET") again { jsonOnce(server, path, method, token, body, workspace) } else jsonOnce(server, path, method, token, body, workspace)

    private fun jsonOnce(server: String, path: String, method: String, token: String?, body: JSONObject?, workspace: String?): JSONObject {
        val c = open(server.trimEnd('/') + path, method, token, if (workspace == null) emptyMap() else mapOf("X-Workspace" to workspace))
        try {
            if (body != null) {
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json")
                c.outputStream.use { it.write(body.toString().toByteArray()) }
            }
            return read(c)
        } finally { c.disconnect() }
    }

    fun putChunk(server: String, path: String, token: String, bytes: ByteArray, count: Int, start: Long, total: Long, mime: String): JSONObject {
        val c = open(server.trimEnd('/') + path, "PUT", token)
        try {
            c.doOutput = true
            c.setFixedLengthStreamingMode(count)
            c.setRequestProperty("Content-Type", mime)
            c.setRequestProperty("Content-Range", "bytes $start-${start + count - 1}/$total")
            c.outputStream.use { it.write(bytes, 0, count) }
            return read(c)
        } finally { c.disconnect() }
    }
}
