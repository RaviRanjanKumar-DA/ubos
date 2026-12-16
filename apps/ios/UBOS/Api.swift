import Foundation
import UIKit

/// A JSON value from UBOS, read loosely (the server adds fields over time; missing ones read as nil).
struct J {
    let raw: Any?
    init(_ raw: Any?) { self.raw = raw is NSNull ? nil : raw }
    subscript(_ key: String) -> J { J((raw as? [String: Any])?[key]) }
    var str: String? { (raw as? String).flatMap { $0.isEmpty ? nil : $0 } ?? (raw as? NSNumber).map { $0.stringValue } }
    var int: Int { (raw as? NSNumber)?.intValue ?? Int(str ?? "") ?? 0 }
    var bool: Bool { (raw as? NSNumber)?.boolValue ?? false }
    var date: Date? { Ist.parse(str) }
    var array: [J] { ((raw as? [Any]) ?? []).map(J.init) }
    var dict: [String: J] { ((raw as? [String: Any]) ?? [:]).mapValues(J.init) }
    var id: String { self["id"].str ?? "" }
    var isNull: Bool { raw == nil }
}

struct ApiError: LocalizedError {
    let status: Int, code: String, message: String
    var errorDescription: String? { message }
}

/// Calls to UBOS. Sign-in uses the website API (organization in X-Tenant); after pairing, the phone uses its own device
/// token (`Authorization: Device …`) for everything, like the Android app. https only outside debug builds.
enum Api {
    static var appVersion: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0" }
    static var deviceName: String { String("\(UIDevice.current.name)".prefix(60)) }

    static func web(_ server: String, org: String, _ path: String, method: String = "POST", bearer: String? = nil, body: [String: Any?]? = nil) async throws -> J {
        var h = ["X-Tenant": org]
        if let bearer { h["Authorization"] = "Bearer \(bearer)" }
        return try await send(server, path, method: method, headers: h, body: body)
    }

    static func device(_ path: String, method: String = "GET", body: [String: Any?]? = nil) async throws -> J {
        let s = Store.shared
        guard let token = s.token else { throw ApiError(status: 401, code: "NOT_PAIRED", message: "Please sign in again") }
        do { return try await send(s.server, path, method: method, headers: ["Authorization": "Device \(token)"], body: body) }
        catch let e as ApiError where e.status == 401 { await MainActor.run { s.signedOut(reason: "Your sign-in on this phone ended. Please sign in again.") }; throw e }
    }

    private static func send(_ server: String, _ path: String, method: String, headers: [String: String], body: [String: Any?]?) async throws -> J {
        let base = server.trimmingCharacters(in: .whitespaces).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let url = URL(string: base + path), let scheme = url.scheme else { throw ApiError(status: 0, code: "BAD_SERVER", message: "Check the server address") }
        #if !DEBUG
        guard scheme == "https" else { throw ApiError(status: 0, code: "HTTPS_ONLY", message: "The server address must start with https://") }
        #endif
        var req = URLRequest(url: url, timeoutInterval: 30)
        req.httpMethod = method
        headers.forEach { req.setValue($1, forHTTPHeaderField: $0) }
        req.setValue("UBOS-iOS/\(appVersion)", forHTTPHeaderField: "User-Agent")
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            // A Swift nil leaves the field out (the server reads it as "not given"); send NSNull() to clear a value.
            req.httpBody = try JSONSerialization.data(withJSONObject: body.compactMapValues { $0 })
        }
        let (data, res): (Data, URLResponse)
        do { (data, res) = try await URLSession.shared.data(for: req) }
        catch { throw ApiError(status: 0, code: "OFFLINE", message: "No connection to UBOS. Check the internet and try again.") }
        let status = (res as? HTTPURLResponse)?.statusCode ?? 0
        let json = J(data.isEmpty ? nil : try? JSONSerialization.jsonObject(with: data))
        guard (200..<300).contains(status) else {
            throw ApiError(status: status, code: json["code"].str ?? "HTTP_\(status)", message: json["message"].str ?? "UBOS answered \(status)")
        }
        return json
    }
}

extension J {
    /// Identity for lists of pipeline rows.
    var stageKey: String { self["stageId"].str ?? self["stage"].str ?? "" }
}
