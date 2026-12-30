import Foundation
import XCTest
import UIKit

final class Keyboard: XCTestCase {
    private struct Target: Decodable {
        let trace: String
        let x, y, width, height, sampleX, sampleY: CGFloat?
    }

    private func waitForTarget(_ name: String) async throws -> Target {
        let url = try XCTUnwrap(URL(string: "__PROBE_TARGET__"))
        for _ in 0..<80 {
            let (data, _) = try await URLSession.shared.data(from: url)
            let result = try JSONDecoder().decode(Target.self, from: data)
            if result.trace == name { return result }
            try await Task.sleep(nanoseconds: 250_000_000)
        }
        print("No visible Safari target: \(name)")
        throw URLError(.timedOut)
    }

    @MainActor
    func testSafari() async throws {
        #if targetEnvironment(simulator)
        continueAfterFailure = false
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        safari.activate()
        let keyboard = safari.keyboards.firstMatch
        @MainActor func tapKey(_ key: XCUIElement) async throws {
            // The key can exist before Safari finishes repositioning the keyboard.
            for _ in 0..<20 {
                if key.isHittable && keyboard.frame.contains(key.frame) {
                    key.tap()
                    return
                }
                try await Task.sleep(nanoseconds: 100_000_000)
            }
            XCTFail("Key not hittable inside keyboard: \(key.frame) vs \(keyboard.frame)")
        }
        @MainActor func calibratedTap(_ name: String) async throws {
            let stage = try await waitForTarget("calibrate-" + name)
            let screen = safari.frame
            let bottom = keyboard.exists ? min(keyboard.frame.minY, screen.maxY) : screen.maxY
            let center = CGPoint(x: screen.midX, y: (screen.minY + bottom) / 2)
            let delta = CGVector(dx: center.x - screen.minX, dy: center.y - screen.minY)
            print("Probe \(name) neutral tap \(center)")
            safari.coordinate(withNormalizedOffset: .zero).withOffset(delta).tap()
            let target: Target
            do {
                target = try await waitForTarget(name)
            } catch {
                // Only inspect bounded obstruction labels in this disposable simulator.
                let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
                for app in [safari, springboard] {
                    let labels = app.alerts.allElementsBoundByIndex.prefix(2).map { String($0.label.prefix(60)) }
                    print("Probe alerts \(labels)")
                }
                let buttons = safari.buttons.allElementsBoundByIndex.prefix(8).map { String($0.label.prefix(32)) }
                print("Probe Safari buttons \(buttons)")
                throw error
            }
            let x = try XCTUnwrap(target.x), y = try XCTUnwrap(target.y)
            let sx = try XCTUnwrap(target.sampleX), sy = try XCTUnwrap(target.sampleY)
            let width = try XCTUnwrap(target.width), height = try XCTUnwrap(target.height)
            XCTAssertEqual(stage.width, target.width)
            XCTAssertEqual(stage.height, target.height)
            XCTAssertTrue(x > 0 && x < width && y > 0 && y < height)
            XCTAssertTrue(sx > 0 && sx < width && sy > 0 && sy < height)
            let scale = screen.width / width
            let point = CGPoint(x: center.x + (x - sx) * scale, y: center.y + (y - sy) * scale)
            XCTAssertTrue(screen.contains(point))
            if name == "tall" { XCTAssertTrue(keyboard.exists) }
            XCTAssertFalse(keyboard.exists && keyboard.frame.contains(point))
            print("Probe \(name) tap \(point)")
            let offset = CGVector(dx: point.x - screen.minX, dy: point.y - screen.minY)
            safari.coordinate(withNormalizedOffset: .zero).withOffset(offset).tap()
        }
        for (name, letter) in [("first", "a"), ("tall", "x")] {
            try await calibratedTap(name)
            XCTAssertTrue(keyboard.waitForExistence(timeout: 8), "No software keyboard")
            let key = keyboard.keys.matching(NSPredicate(format: "label ==[c] %@", letter)).firstMatch
            XCTAssertTrue(key.waitForExistence(timeout: 5), "No letter key: \(letter)")
            try await tapKey(key)
            XCTAssertTrue(keyboard.exists)
        }
        for (phase, label) in [("return", "return"), ("next-letter", "b")] {
            _ = try await waitForTarget(phase)
            XCTAssertTrue(keyboard.exists, "Keyboard dismissed before \(phase)")
            let predicate = NSPredicate(format: "label ==[c] %@ OR identifier ==[c] %@", label, label)
            let key = keyboard.descendants(matching: .any).matching(predicate).firstMatch
            XCTAssertTrue(key.waitForExistence(timeout: 5), "Missing software key: \(label)")
            try await tapKey(key)
            XCTAssertTrue(keyboard.exists)
        }
        // Only the disposable simulator changes orientation. Wait for the
        // page's settled caret sample before moving to the next orientation.
        _ = try await waitForTarget("rotate-landscape")
        XCTAssertTrue(keyboard.exists)
        XCUIDevice.shared.orientation = .landscapeLeft
        _ = try await waitForTarget("rotate-portrait")
        XCTAssertTrue(safari.frame.width > safari.frame.height)
        XCTAssertTrue(keyboard.exists && keyboard.frame.intersects(safari.frame))
        XCUIDevice.shared.orientation = .portrait
        // Pointliner's own button, not Safari chrome or a keyboard accessory.
        _ = try await waitForTarget("dismiss")
        XCTAssertTrue(safari.frame.height > safari.frame.width)
        XCTAssertTrue(keyboard.exists && keyboard.frame.intersects(safari.frame))
        let done = safari.buttons.matching(NSPredicate(format: "label == %@", "Done editing")).firstMatch
        XCTAssertTrue(done.waitForExistence(timeout: 5), "Missing Done editing button")
        XCTAssertTrue(done.isHittable)
        XCTAssertTrue(keyboard.exists)
        done.tap()
        _ = try await waitForTarget("calibrate-capture")
        for _ in 0..<20 {
            if !keyboard.exists { break }
            try await Task.sleep(nanoseconds: 250_000_000)
        }
        XCTAssertFalse(keyboard.exists, "Software keyboard remained after Done editing")

        try await calibratedTap("capture")
        _ = try await waitForTarget("capture-type")
        // Opening the strip must focus its input without a second tap.
        XCTAssertTrue(keyboard.waitForExistence(timeout: 8), "No Capture software keyboard")
        let captureKey = keyboard.keys.matching(NSPredicate(format: "label ==[c] %@", "a")).firstMatch
        XCTAssertTrue(captureKey.waitForExistence(timeout: 5), "Missing Capture letter key: a")
        // Fresh simulators can cover the keys with the slide-to-type lesson.
        // Never accept an unrelated Continue button or a system prompt.
        if !captureKey.isHittable {
            let lesson = safari.staticTexts.matching(NSPredicate(format:
                "label BEGINSWITH %@", "Speed up your typing by sliding your finger")).firstMatch
            let next = safari.buttons.matching(NSPredicate(format: "label == %@", "Continue")).firstMatch
            if lesson.exists && lesson.isHittable && next.exists && next.isHittable &&
                lesson.frame.midY > keyboard.frame.minY && next.frame.midY > lesson.frame.maxY {
                print("Probe dismissing slide-to-type lesson")
                next.tap()
            }
        }
        try await tapKey(captureKey)
        _ = try await waitForTarget("capture-submit")
        let submit = safari.buttons.matching(NSPredicate(format: "label == %@", "Capture")).firstMatch
        XCTAssertTrue(submit.waitForExistence(timeout: 5), "Missing Capture strip button")
        XCTAssertTrue(keyboard.exists && submit.isHittable)
        submit.tap()
        _ = try await waitForTarget("captured")
        #else
        XCTFail("Simulator only")
        #endif
    }
}
