import WebKit
import AVFoundation

// Keep capture and remote rendering in WebKit. No second camera or copy of the call.
private final class PaksapCallController: CAPBridgeViewController {
    private let callAudio = PaksapCallAudio()
    override func webViewConfiguration(for configuration: InstanceConfiguration) -> WKWebViewConfiguration {
        let options = super.webViewConfiguration(for: configuration)
        options.allowsInlineMediaPlayback = true
        options.allowsPictureInPictureMediaPlayback = true
        return options
    }
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        webView?.configuration.userContentController.add(callAudio, name: "paksapAudio")
        NotificationCenter.default.addObserver(self, selector: #selector(leaving),
            name: UIApplication.willResignActiveNotification, object: nil)
    }
    @objc private func leaving() {
        guard callAudio.activeID != nil else { return }
        webView?.evaluateJavaScript("window.dispatchEvent(new Event('paksap:will-background'))", completionHandler: nil)
    }
}

private final class PaksapCallAudio: NSObject, WKScriptMessageHandler {
    private(set) var activeID: String?
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame,
              let url = message.frameInfo.request.url, url.scheme == "https",
              url.host == "paksap.com", (url.port ?? 443) == 443,
              url.path == "/" || url.path == "/index.html",
              let body = message.body as? [String: Any],
              let id = body["id"] as? String, !id.isEmpty, id.count <= 128,
              let active = body["active"] as? Bool else { return }
        let session = AVAudioSession.sharedInstance()
        do {
            if active {
                let video = body["video"] as? Bool == true
                try session.setCategory(.playAndRecord, mode: video ? .videoChat : .voiceChat,
                                        options: [.allowBluetooth, .defaultToSpeaker])
                try session.setActive(true)
                activeID = id
            } else if activeID == id {
                activeID = nil
                try session.setActive(false, options: .notifyOthersOnDeactivation)
            }
        } catch {
            NSLog("PAKSAP could not change the active call audio session")
        }
    }
}
