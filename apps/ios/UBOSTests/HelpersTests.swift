import XCTest
@testable import UBOS

final class HelpersTests: XCTestCase {
    func testPhoneKeyUsesLastTenDigits() {
        XCTAssertEqual(Phones.key("+91 98765 11111"), "9876511111")
        XCTAssertEqual(Phones.key("09876511111"), "9876511111")
        XCTAssertEqual(Phones.key(nil), "")
    }
    func testWhatsAppNumberGetsCountryCode() {
        XCTAssertEqual(Phones.waNumber("98765 11111"), "919876511111")
        XCTAssertEqual(Phones.waNumber("09876511111"), "919876511111")
        XCTAssertEqual(Phones.waNumber("+1 415 555 0100"), "14155550100")
    }
    func testHiddenNumbersCannotBeDialled() {
        XCTAssertNil(Phones.telURL("98******11"))
        XCTAssertEqual(Phones.telURL("+91 98765 11111")?.absoluteString, "tel:+919876511111")
    }
    func testTemplatesFillWhatsAppSmsAndNamedSlots() {
        let lead: [String: String?] = ["name": "Asha", "city": "Pune", "owner": "Arjun"]
        XCTAssertEqual(Templates.fill("Hi {{1}}, from {{2}}", variables: ["name", "owner"], lead: lead), "Hi Asha, from Arjun")
        XCTAssertEqual(Templates.fill("Dear {#var#} of {#var#}", variables: ["name", "cf:company"], lead: lead, custom: ["company": "Acme"]), "Dear Asha of Acme")
        XCTAssertEqual(Templates.fill("Namaste {{name}} ({{city}}) {{3}}", variables: ["text:x"], lead: lead), "Namaste Asha (Pune) ")
    }
    func testIstDates() {
        let d = Ist.parse("2026-12-16T04:30:00.000Z")!
        XCTAssertEqual(Ist.time(d).lowercased(), "10:00 am")
        XCTAssertEqual(Ist.day(d), "2026-12-16")
        XCTAssertEqual(Ist.duration(65), "1m 05s")
        XCTAssertEqual(Ist.isoString(Ist.daysAhead(d, days: 1, hour: 10)), "2026-12-17T04:30:00.000Z")
    }
}
