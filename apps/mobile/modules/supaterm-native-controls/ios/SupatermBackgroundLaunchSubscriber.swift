import Expo
import ExpoModulesCore
import EXUpdates
import React

public final class SupatermBackgroundLaunchSubscriber: ExpoAppDelegateSubscriber, AppControllerDelegate {
  private var hasRootView = false
  private var provider: ExpoReactNativeFactoryProvider? {
    UIApplication.shared.delegate as? ExpoReactNativeFactoryProvider
  }

  public func customizeRootView(_ rootView: UIView) {
    hasRootView = true
  }

  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    guard !EXAppDefines.APP_DEBUG else { return false }
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
      guard let provider = self.provider, provider.window == nil, !self.hasRootView else { return }
      AppController.initializeWithoutStarting()
      let updates = AppController.sharedInstance
      if !updates.isActiveController {
        self.startHost(bundleURL: nil)
      } else if !updates.isStarted {
        updates.delegate = self
        updates.start()
      }
    }
    return false
  }

  public nonisolated func appController(
    _ controller: AppControllerInterface,
    didStartWithSuccess success: Bool
  ) {
    MainActor.assumeIsolated {
      guard !hasRootView else { return }
      if provider?.window == nil {
        startHost(bundleURL: controller.launchAssetUrl())
      } else {
        ExpoAppDelegateSubscriberRepository.reactDelegateHandlers.lazy
          .compactMap { $0 as? ExpoUpdatesReactDelegateHandler }
          .first?.appController(controller, didStartWithSuccess: success)
      }
    }
  }

  private func startHost(bundleURL: URL?) {
    guard let factory = provider?.reactNativeFactory else { return }
    factory.rootViewFactory.initializeReactHost(
      launchOptions: nil,
      bundleConfiguration: ExpoBundleConfiguration.configuration(bundleURL: bundleURL),
      devMenuConfiguration: factory.devMenuConfiguration ?? RCTDevMenuConfiguration()
    )
  }
}
