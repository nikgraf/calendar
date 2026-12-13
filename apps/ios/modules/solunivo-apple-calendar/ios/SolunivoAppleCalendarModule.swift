import ExpoModulesCore

/// One generic entry point: the JS side speaks the same `calendar.<method>`
/// + params protocol as the macOS helper, and both dispatch through
/// AppleCalendarDispatch (AppleCalendarBridge.swift, shared).
/// `calendarChanged` mirrors the helper's id-less event line.
public class SolunivoAppleCalendarModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SolunivoAppleCalendar")

    Events("calendarChanged")

    // The module holder owns this closure, so it may keep the module; only
    // the observer, which the shared bridge keeps past a reload, must not.
    OnStartObserving { [self] in
      Task {
        await AppleCalendarBridge.shared.observeChanges { [weak self] in
          self?.sendEvent("calendarChanged")
        }
      }
    }

    // Apple's event view, where an invitation on an Apple calendar is
    // answered (AppleEventView.swift). Resolves with how it closed, or
    // "missing" when the event is gone or nothing can present it.
    AsyncFunction("showEvent") { (eventId: String, startUtc: Double?, promise: Promise) in
      MainActor.assumeIsolated {
        let presenter = appContext?.utilities?.currentViewController()
        let shown = AppleEventView.show(eventId: eventId, startUtc: startUtc, from: presenter) {
          promise.resolve($0)
        }
        if !shown {
          promise.resolve("missing")
        }
      }
    }.runOnQueue(.main)

    AsyncFunction("invoke") { (method: String, params: [String: Any]?) async throws -> [String: Any] in
      do {
        return try await AppleCalendarDispatch.invoke(method: method, params: params ?? [:])
      } catch let error as AppleCalendarBridgeError {
        // Same wire message as the helper, so the TS client maps it identically.
        throw Exception(name: "AppleCalendarBridgeError", description: error.message)
      }
    }
  }
}
