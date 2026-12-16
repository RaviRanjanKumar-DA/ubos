import Foundation

/// Pure helpers (unit tested): phone numbers, IST dates and message templates. Same rules as the Android app.
enum Phones {
    /// Numbers are compared on their last 10 digits, so +91 and 0 prefixes do not matter.
    static func key(_ number: String?) -> String { String((number ?? "").filter(\.isNumber).suffix(10)) }

    /// wa.me wants the number with the country code and no "+"; 10-digit Indian numbers get 91.
    static func waNumber(_ number: String) -> String {
        let d = number.filter(\.isNumber)
        if d.count == 10 { return "91" + d }
        if d.count == 11 && d.hasPrefix("0") { return "91" + d.dropFirst() }
        return d
    }

    /// A tel: URL for a number; nil when the number is hidden (masked by the person's role).
    static func telURL(_ number: String?) -> URL? {
        guard let n = number, !n.contains("*") else { return nil }
        let d = n.filter { $0.isNumber || $0 == "+" }
        return d.count >= 6 ? URL(string: "tel:\(d)") : nil
    }
}

/// UBOS shows every date in IST, whatever the phone is set to.
enum Ist {
    static let zone = TimeZone(identifier: "Asia/Kolkata")!
    private static func fmt(_ p: String) -> DateFormatter {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_IN"); f.timeZone = zone; f.dateFormat = p; return f
    }
    private static let iso: ISO8601DateFormatter = { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f }()
    private static let isoPlain = ISO8601DateFormatter()
    static func dateTime(_ d: Date) -> String { fmt("d MMM, h:mm a").string(from: d) }
    static func time(_ d: Date) -> String { fmt("h:mm a").string(from: d) }
    static func day(_ d: Date) -> String { fmt("yyyy-MM-dd").string(from: d) }
    static func isoString(_ d: Date) -> String { iso.string(from: d) }
    static func parse(_ s: String?) -> Date? {
        guard let s, !s.isEmpty else { return nil }
        return iso.date(from: s) ?? isoPlain.date(from: s)
    }
    /// `days` days from now at `hour`:00 IST.
    static func daysAhead(_ now: Date, days: Int, hour: Int) -> Date {
        var cal = Calendar(identifier: .gregorian); cal.timeZone = zone
        let start = cal.startOfDay(for: now)
        return cal.date(byAdding: DateComponents(day: days, hour: hour), to: start)!
    }
    /// "1m 05s" style talk time.
    static func duration(_ sec: Int) -> String { sec < 60 ? "\(sec)s" : "\(sec / 60)m \(String(format: "%02d", sec % 60))s" }
}

enum Templates {
    /// Fills a WhatsApp / SMS template for one lead. WhatsApp uses {{1}}, {{2}}…, SMS (DLT) uses {#var#} in order;
    /// `variables` says what fills each: name | mobile | city | owner | cf:<key> | text:<fixed>. {{name}} also works.
    static func fill(_ body: String, variables: [String], lead: [String: String?], custom: [String: String?] = [:]) -> String {
        func value(_ spec: String) -> String {
            if spec.hasPrefix("text:") { return String(spec.dropFirst(5)) }
            if spec.hasPrefix("cf:") { return (custom[String(spec.dropFirst(3))] ?? nil) ?? "" }
            return (lead[spec] ?? nil) ?? ""
        }
        var out = replace(body, pattern: #"\{\{(\d+)\}\}"#) { groups in
            guard let i = Int(groups[1]), i >= 1, i <= variables.count else { return "" }
            return value(variables[i - 1])
        }
        var n = 0
        out = replace(out, pattern: #"\{#var#\}"#) { _ in defer { n += 1 }; return n < variables.count ? value(variables[n]) : "" }
        out = replace(out, pattern: #"\{\{(name|mobile|city|owner)\}\}"#) { groups in (lead[groups[1]] ?? nil) ?? "" }
        return out
    }

    private static func replace(_ s: String, pattern: String, with fn: ([String]) -> String) -> String {
        guard let re = try? NSRegularExpression(pattern: pattern) else { return s }
        let ns = s as NSString
        var out = "", last = 0
        for m in re.matches(in: s, range: NSRange(location: 0, length: ns.length)) {
            out += ns.substring(with: NSRange(location: last, length: m.range.location - last))
            let groups = (0..<m.numberOfRanges).map { m.range(at: $0).location == NSNotFound ? "" : ns.substring(with: m.range(at: $0)) }
            out += fn(groups)
            last = m.range.location + m.range.length
        }
        return out + ns.substring(from: last)
    }
}
