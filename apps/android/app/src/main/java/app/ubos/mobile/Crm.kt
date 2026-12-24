package app.ubos.mobile

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** The CRM screens' calls to UBOS. Every call runs as the paired person, with the same rules as the website. */
class Crm(ctx: Context) {
    private val store = Store(ctx)
    private fun token() = store.token ?: throw ApiError(401, "NOT_PAIRED", "This phone is not paired")
    private fun get(path: String) = Api.json(store.server, path, "GET", token())
    private fun post(path: String, body: JSONObject) = Api.json(store.server, path, "POST", token(), body)
    private fun enc(s: String) = java.net.URLEncoder.encode(s, "UTF-8")

    fun search(q: String, stageId: String?, closed: Boolean): List<JSONObject> {
        val path = "/mobile/v1/leads?limit=200&closed=${if (closed) 1 else 0}" + (if (q.isNotBlank()) "&q=${enc(q)}" else "") + (if (stageId != null) "&stageId=$stageId" else "")
        return Api.array(store.server, path, token()).objects()
    }
    fun lead(id: String) = get("/mobile/v1/leads/$id")
    fun create(body: JSONObject) = post("/mobile/v1/leads", body)
    fun stage(id: String, stageId: String, lostReason: String?) = post("/mobile/v1/leads/$id/stage", JSONObject().put("stageId", stageId).apply { if (lostReason != null) put("lostReason", lostReason) })
    fun status(id: String, status: String?) = post("/mobile/v1/leads/$id/status", JSONObject().put("status", status ?: JSONObject.NULL))
    fun note(id: String, remark: String) = post("/mobile/v1/leads/$id/notes", JSONObject().put("remark", remark))
    fun followUp(id: String, dueAt: Long, note: String?) = post("/mobile/v1/leads/$id/follow-ups", JSONObject().put("dueAt", Ist.iso(dueAt)).apply { if (!note.isNullOrBlank()) put("note", note) })
    fun followUpDone(id: String, outcome: String?) = post("/mobile/v1/follow-ups/$id/done", JSONObject().apply { if (!outcome.isNullOrBlank()) put("outcome", outcome) })
    fun noticeRead(id: String) = post("/mobile/v1/notices/read", JSONObject().put("ids", JSONArray(listOf(id))))
    fun taskDone(id: String) = post("/mobile/v1/tasks/$id/done", JSONObject())
    fun message(id: String, channel: String, text: String, template: String?) = post("/mobile/v1/leads/$id/messages", JSONObject().put("channel", channel).put("text", text).apply { if (template != null) put("template", template) })
    fun calls(days: Int) = Api.array(store.server, "/mobile/v1/calls?days=$days", token()).objects()
    fun stats(range: String) = get("/mobile/v1/stats?range=$range")
    /** Which of these numbers belong to customers in UBOS: number → lead id. */
    fun match(numbers: List<String>): Map<String, String> {
        val r = post("/mobile/v1/numbers/match", JSONObject().put("numbers", JSONArray(numbers)))
        return r.optJSONArray("matches").objects().associate { it.getString("number") to it.getString("leadId") }
    }
}

/** A JSON array of strings as a list. */
fun JSONArray?.strings(): List<String> = if (this == null) emptyList() else (0 until length()).map { getString(it) }

fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).map { getJSONObject(it) }

/** A JSON string that may be null on the server. */
fun JSONObject.str(key: String): String? = if (isNull(key)) null else optString(key).takeIf { it.isNotEmpty() && it != "null" }

/** The lists sent with every sync: business lines, stages, statuses, templates, custom fields. Pure, so it can be tested. */
class Meta(private val sync: JSONObject?) {
    val leads: List<JSONObject> get() = sync?.optJSONArray("leads").objects()
    val workspaces: List<JSONObject> get() = sync?.optJSONArray("workspaces").objects()
    /** Whether this person's role opens leads: null until the first sync has said so. Servers before 0.7 always had leads. */
    val sells: Boolean? get() = sync?.let { me.optBoolean("leads", true) }
    val me: JSONObject get() = sync?.optJSONObject("me") ?: JSONObject()
    fun pipeline(id: String?) = sync?.optJSONArray("pipelines").objects().firstOrNull { it.optString("id") == id }
    fun pipelinesOf(workspaceId: String) = sync?.optJSONArray("pipelines").objects().filter { it.optString("workspaceId") == workspaceId }
    fun stages(pipelineId: String?) = pipeline(pipelineId)?.optJSONArray("stages").objects()
    /** Open stages of every pipeline, named "Pipeline · Stage" when a person works in more than one pipeline. */
    fun allOpenStages(): List<Pair<String, String>> {
        val ps = sync?.optJSONArray("pipelines").objects()
        return ps.flatMap { p -> p.optJSONArray("stages").objects().filter { !it.optBoolean("isWon") && !it.optBoolean("isLost") }.map { it.getString("id") to (if (ps.size > 1) p.optString("name") + " · " else "") + it.optString("name") } }
    }
    fun options(workspaceId: String?, kind: String) = sync?.optJSONArray("options").objects().filter { it.optString("workspaceId") == workspaceId && it.optString("kind") == kind }
    fun dispositions(workspaceId: String?) = sync?.optJSONArray("dispositions").objects().filter { it.optString("workspaceId") == workspaceId }
    fun fields(workspaceId: String?) = sync?.optJSONArray("fields").objects().filter { it.optString("workspaceId") == workspaceId }
    fun templates(channel: String) = sync?.optJSONArray("templates").objects().filter { it.optString("channel") == channel }
    fun lead(id: String?) = leads.firstOrNull { it.optString("id") == id }
    val followUps: List<JSONObject> get() = sync?.optJSONArray("followUps").objects()
    val tasks: List<JSONObject> get() = sync?.optJSONArray("tasks").objects()
}

object Templates {
    /**
     * Fills a WhatsApp / SMS template for one lead. WhatsApp uses {{1}}, {{2}}…, SMS (DLT) uses {#var#} in order;
     * `variables` says what fills each: name | mobile | city | owner | cf:<key> | text:<fixed>. {{name}} also works.
     */
    fun fill(body: String, variables: List<String>, lead: Map<String, String?>, custom: Map<String, String?> = emptyMap()): String {
        fun value(spec: String): String = when {
            spec.startsWith("text:") -> spec.removePrefix("text:")
            spec.startsWith("cf:") -> custom[spec.removePrefix("cf:")] ?: ""
            else -> lead[spec] ?: ""
        }
        var out = Regex("""\{\{(\d+)\}\}""").replace(body) { m -> variables.getOrNull(m.groupValues[1].toInt() - 1)?.let(::value) ?: "" }
        var i = 0
        out = Regex("""\{#var#\}""").replace(out) { variables.getOrNull(i++)?.let(::value) ?: "" }
        out = Regex("""\{\{(name|mobile|city|owner)\}\}""").replace(out) { m -> lead[m.groupValues[1]] ?: "" }
        return out
    }

    /** wa.me wants the number with the country code and no "+"; 10-digit Indian numbers get 91. */
    fun waNumber(number: String): String {
        val d = number.filter { it.isDigit() }
        return if (d.length == 10) "91$d" else if (d.length == 11 && d.startsWith("0")) "91" + d.drop(1) else d
    }
}
