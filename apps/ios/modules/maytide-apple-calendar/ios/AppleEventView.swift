import EventKit
import EventKitUI
import UIKit

/// Apple's own view of one event, presented over the app: the only way an
/// app can answer an invitation on an Apple calendar. EventKit keeps
/// `participantStatus` read-only, while EventKitUI's view shows Accept,
/// Maybe and Decline for an invitation and has the system send the reply
/// through the calendar's account (iCloud, Exchange). The app never writes
/// the status; it reads the result back through EventKit's change
/// notification like any edit made in Calendar.
@MainActor
final class AppleEventView: NSObject, EKEventViewDelegate, UIAdaptivePresentationControllerDelegate {
  /// The one presented now, kept alive until it is closed.
  private static var shown: AppleEventView?

  private let store = EKEventStore()
  private var done: ((String) -> Void)?
  private weak var navigation: UINavigationController?

  /// Presents the event with EventKit's `eventId`; for an occurrence of a
  /// series the one starting at `startUtc` (milliseconds), which the
  /// identifier alone does not pick. For an occurrence changed on its own
  /// the app passes that one's `<series id>/RID=<n>` (`eventKitId`), so one
  /// moved onto another occurrence's start is told from it. False when it is not found or nothing
  /// can present it. `done` hears how it closed: `responded` (an answer
  /// went out), `deleted`, or `done`.
  static func show(
    eventId: String, startUtc: Double?, from presenter: UIViewController?,
    done: @escaping (String) -> Void
  ) -> Bool {
    // One closed in code (its sheet dismissed under it) never told its
    // delegate: it is done all the same.
    if let previous = shown, previous.navigation?.presentingViewController == nil {
      previous.finish("done")
    }
    guard shown == nil, let presenter else {
      return false
    }
    let view = AppleEventView()
    guard let event = view.find(eventId: eventId, startUtc: startUtc) else {
      return false
    }
    let controller = EKEventViewController()
    controller.event = event
    controller.allowsEditing = false
    controller.allowsCalendarPreview = true
    controller.delegate = view
    let navigation = UINavigationController(rootViewController: controller)
    navigation.presentationController?.delegate = view
    view.done = done
    view.navigation = navigation
    shown = view
    presenter.present(navigation, animated: true)
    // UIKit refuses a present while another runs (a sheet still closing):
    // nothing is up, so nothing will close it.
    if navigation.presentingViewController == nil {
      view.done = nil
      shown = nil
      return false
    }
    return true
  }

  private func find(eventId: String, startUtc: Double?) -> EKEvent? {
    if let startUtc {
      // The nearest of the series' occurrences, a day either side. An
      // all-day one starts at its date's midnight here, the app's at that
      // date's UTC midnight: compared at the local one, or east of UTC+12
      // the next day's would be nearer.
      let start = Date(timeIntervalSince1970: startUtc / 1000)
      let day = Self.localMidnight(ofUTCDate: start)
      let distance = { (event: EKEvent) in
        abs(event.startDate.timeIntervalSince(event.isAllDay ? day : start))
      }
      let predicate = store.predicateForEvents(
        withStart: start.addingTimeInterval(-86_400), end: start.addingTimeInterval(86_400),
        calendars: nil)
      let around = store.events(matching: predicate)
      let exact = around.filter { $0.eventIdentifier == eventId }
      // Given its series' id when that read found nothing: then any of the
      // series' occurrences, one changed on its own included.
      let candidates =
        exact.isEmpty ? around.filter { $0.eventIdentifier.hasPrefix(eventId + "/RID=") } : exact
      if let nearest = candidates.min(by: { distance($0) < distance($1) }) {
        return nearest
      }
    }
    return store.event(withIdentifier: eventId)
  }

  /// Midnight here of the date `instant` falls on in UTC. Both calendars
  /// Gregorian: `Calendar.current` may be another (Buddhist, Japanese),
  /// which would read the year as its own.
  private static func localMidnight(ofUTCDate instant: Date) -> Date {
    var utc = Calendar(identifier: .gregorian)
    utc.timeZone = .gmt
    var local = Calendar(identifier: .gregorian)
    local.timeZone = .current
    return local.date(from: utc.dateComponents([.year, .month, .day], from: instant)) ?? instant
  }

  private func finish(_ outcome: String) {
    done?(outcome)
    done = nil
    Self.shown = nil
  }

  nonisolated func eventViewController(
    _ controller: EKEventViewController, didCompleteWith action: EKEventViewAction
  ) {
    MainActor.assumeIsolated {
      controller.navigationController?.dismiss(animated: true)
      switch action {
      case .responded: finish("responded")
      case .deleted: finish("deleted")
      default: finish("done")
      }
    }
  }

  /// Swiped down without a button.
  nonisolated func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    MainActor.assumeIsolated {
      finish("done")
    }
  }
}
