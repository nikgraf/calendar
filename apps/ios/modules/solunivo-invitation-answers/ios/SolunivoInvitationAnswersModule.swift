import ExpoModulesCore
import ExpoNotifications
import Foundation
import UIKit
import UserNotifications

/// The answers given with an invitation notification's buttons (Accept,
/// Maybe, Decline), kept until the app's JavaScript takes them and queues
/// each like an answer given in the app (`src/invitationAnswers.ts`).
///
/// The buttons answer without opening the app. iOS then launches or wakes
/// it in the background and hands the response to the notification
/// center's delegate, expo-notifications' manager, which passes it to the
/// delegates added to it and returns at once. Its own JavaScript event
/// reaches no listener when the app had been terminated: React Native
/// starts only two seconds later, without a window
/// (`solunivo-background-launch`), and iOS may suspend the app before. So
/// the answer is written to the user defaults here, before anything waits,
/// and the app asks iOS for the time its JavaScript needs to send it; a
/// later run (the next background refresh or launch) sends what this one
/// did not.
final class InvitationAnswers: NotificationDelegate, @unchecked Sendable {
  static let shared = InvitationAnswers()

  /// The category the invitation notifications carry (`src/notificationSink.ts`).
  private static let category = "solunivo.invitation"
  /// Its buttons' identifiers.
  private static let actions: Set<String> = ["accept", "decline", "maybe"]
  private static let pendingKey = "SolunivoInvitationAnswers.pending"
  /// The most answers kept: a few taps a day, never sent, should not grow the defaults.
  private static let keptPending = 50

  private let lock = NSLock()

  func didReceive(
    _ response: UNNotificationResponse, completionHandler: @escaping () -> Void
  ) -> Bool {
    let content = response.notification.request.content
    guard content.categoryIdentifier == Self.category,
      Self.actions.contains(response.actionIdentifier),
      let target = content.userInfo["target"],
      JSONSerialization.isValidJSONObject(target),
      let data = try? JSONSerialization.data(withJSONObject: target),
      let json = String(data: data, encoding: .utf8)
    else {
      // Not ours, or a tap on the notification itself: expo-notifications
      // hands that to JavaScript as before.
      return false
    }
    let answer: [String: Any] = [
      "action": response.actionIdentifier,
      "answeredAt": Date().timeIntervalSince1970 * 1000,
      "target": json,
    ]
    lock.withLock {
      let pending = Self.pending() + [answer]
      UserDefaults.standard.set(Array(pending.suffix(Self.keptPending)), forKey: Self.pendingKey)
    }
    Task { @MainActor in
      Self.keepRunning()
    }
    // Not handled here: expo-notifications still tells JavaScript, which
    // then takes the answer at once when it is running.
    return false
  }

  /// The answers not taken yet, oldest first, and forgets them.
  func take() -> [[String: Any]] {
    lock.withLock {
      let pending = Self.pending()
      UserDefaults.standard.removeObject(forKey: Self.pendingKey)
      return pending
    }
  }

  /**
   Puts answers taken back in front of any kept since: JavaScript could
   not queue them (its backend did not start), and a later run tries again.
   */
  func restore(_ answers: [[String: Any]]) {
    lock.withLock {
      let pending = answers + Self.pending()
      UserDefaults.standard.set(Array(pending.suffix(Self.keptPending)), forKey: Self.pendingKey)
    }
  }

  private static func pending() -> [[String: Any]] {
    UserDefaults.standard.array(forKey: pendingKey) as? [[String: Any]] ?? []
  }

  @MainActor private static var backgroundTask: UIBackgroundTaskIdentifier = .invalid

  /// Asks iOS to keep the app running while JavaScript sends the answer:
  /// it may otherwise suspend the app as soon as the response is handled.
  /// iOS ends it after about 30 seconds; JavaScript ends it sooner.
  @MainActor private static func keepRunning() {
    guard backgroundTask == .invalid else {
      return
    }
    backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "Invitation answer") {
      finish()
    }
  }

  /// The answers went out (or could not): iOS may suspend the app again.
  @MainActor static func finish() {
    guard backgroundTask != .invalid else {
      return
    }
    UIApplication.shared.endBackgroundTask(backgroundTask)
    backgroundTask = .invalid
  }
}

public final class InvitationAnswersAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    // Before the launch call returns, as iOS requires of the notification
    // center's delegate: a launch for a button's answer delivers it right
    // after. The manager offers a response that came before to each
    // delegate it is given, too.
    NotificationCenterManager.shared.addDelegate(InvitationAnswers.shared)
    return false
  }
}

public class SolunivoInvitationAnswersModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SolunivoInvitationAnswers")

    Function("take") { () -> [[String: Any]] in
      InvitationAnswers.shared.take()
    }

    Function("restore") { (answers: [[String: Any]]) in
      InvitationAnswers.shared.restore(answers)
    }

    AsyncFunction("finish") { () async in
      await InvitationAnswers.finish()
    }
  }
}
