@preconcurrency import AVFoundation
import Observation
import UIKit

/// Looks for a Pocket Steps code through the back camera. Nothing is recorded.
@MainActor
@Observable
final class Camera: NSObject {
    enum State { case starting, running, denied, missing }
    enum Sighting: Equatable {
        /// Something to connect to, and where it is on screen.
        case pairing(Pairing, CGRect)
        /// One of our codes that this version can't read.
        case newer
        case other
    }

    private(set) var state = State.starting
    /// What the camera sees now. Stays put once it's something to connect to.
    private(set) var sighting: Sighting?

    @ObservationIgnored let preview = AVCaptureVideoPreviewLayer()
    @ObservationIgnored private let session = AVCaptureSession()
    /// Starting the camera takes a moment, so it doesn't happen on the main thread.
    @ObservationIgnored private let queue = DispatchQueue(label: "camera")
    @ObservationIgnored private var forgetting: Task<Void, Never>?
    @ObservationIgnored private var isStopped = false

    func start() async {
        guard await AVCaptureDevice.requestAccess(for: .video) else {
            state = .denied
            return
        }
        // It may have been closed while iOS was asking.
        guard !isStopped, state != .running else { return }
        guard setUp() else {
            state = .missing
            return
        }
        preview.session = session
        preview.videoGravity = .resizeAspectFill
        await withCheckedContinuation { done in
            queue.async { [session] in
                session.startRunning()
                done.resume()
            }
        }
        state = .running
    }

    func stop() {
        isStopped = true
        forgetting?.cancel()
        queue.async { [session] in session.stopRunning() }
    }

    private func setUp() -> Bool {
        guard session.inputs.isEmpty else { return true }
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
              let input = try? AVCaptureDeviceInput(device: device)
        else { return false }
        let output = AVCaptureMetadataOutput()
        session.beginConfiguration()
        defer { session.commitConfiguration() }
        guard session.canAddInput(input), session.canAddOutput(output) else { return false }
        session.addInput(input)
        session.addOutput(output)
        guard output.availableMetadataObjectTypes.contains(.qr) else { return false }
        output.metadataObjectTypes = [.qr]
        output.setMetadataObjectsDelegate(self, queue: .main)
        // A little closer, so the code can be read from where you sit.
        if (try? device.lockForConfiguration()) != nil {
            device.videoZoomFactor = min(1.5, device.maxAvailableVideoZoomFactor)
            device.unlockForConfiguration()
        }
        return true
    }

    private func saw(_ codes: [AVMetadataMachineReadableCodeObject]) {
        guard !isStopped, !codes.isEmpty else { return }
        if case .pairing = sighting { return }
        var seen = Sighting.other
        for code in codes {
            guard let link = code.stringValue.flatMap(URL.init(string:)), link.scheme == "pocketsteps" else { continue }
            if let pairing = Pairing(link: link) {
                forgetting?.cancel()
                sighting = .pairing(pairing, preview.transformedMetadataObject(for: code)?.bounds ?? .null)
                return
            }
            seen = .newer
        }
        if sighting != seen { sighting = seen }
        // Long enough to read what's wrong with it.
        forgetting?.cancel()
        forgetting = Task { [weak self] in
            try? await Task.sleep(for: .seconds(3))
            if !Task.isCancelled { self?.sighting = nil }
        }
    }
}

extension Camera: AVCaptureMetadataOutputObjectsDelegate {
    nonisolated func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
        nonisolated(unsafe) let codes = objects.compactMap { $0 as? AVMetadataMachineReadableCodeObject }
        MainActor.assumeIsolated { saw(codes) }
    }
}
