import SwiftUI

struct ContentView: View {
    let tracker: WalkTracker
    @Environment(\.scenePhase) private var phase
    @Environment(\.openURL) private var openURL
    @State private var pairing: Pairing?
    @State private var isAsking = false
    @State private var isUnreadable = false
    @State private var isForgetting = false
    @State private var isLeavingPage = false
    @State private var showsHistory = false
    @State private var isScanning = false

    var body: some View {
        ZStack {
            if showsHistory { history.transition(.opacity) } else { walk.transition(.opacity) }
        }
        .background(Theme.night)
        .task { tracker.connect() }
        .onChange(of: phase, initial: true) { if phase == .active { tracker.opened() } }
        .onOpenURL { link in
            isScanning = false
            pairing = Pairing(link: link)
            isAsking = pairing != nil
            isUnreadable = pairing == nil
        }
        .fullScreenCover(isPresented: $isScanning) {
            // Opening the camera and pointing it at the code says yes already.
            ScanScreen(found: { pairing in
                isScanning = false
                tracker.pair(pairing)
            }, close: { isScanning = false })
        }
        // Any website could open a link like this, so always ask.
        .alert(pairing?.question ?? "", isPresented: $isAsking, presenting: pairing) { pairing in
            Button("Connect") { tracker.pair(pairing) }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("Only connect if you just scanned the code on your own computer.")
        }
        .confirmationDialog("Stop sending steps to this Mac?", isPresented: $isForgetting, titleVisibility: .visible) {
            Button("Forget this Mac", role: .destructive) { tracker.forgetMac() }
        } message: {
            Text("To connect again, scan the code on your Mac.")
        }
        .confirmationDialog("Stop showing your steps on the web page?", isPresented: $isLeavingPage, titleVisibility: .visible) {
            Button("Disconnect", role: .destructive) { tracker.forgetPage() }
        } message: {
            Text("To connect again, scan the code on the page.")
        }
        .alert("That code didn’t work", isPresented: $isUnreadable) {
            Button("OK") {}
        } message: {
            Text("Scan the code on the StepHum page on your computer. If it’s the right one, update this app.")
        }
    }

    private var history: some View {
        HistoryScreen(
            history: tracker.today.flatMap { today in tracker.history?.adding(today: today) } ?? tracker.history,
            liveSteps: tracker.isWalking && !tracker.isPretend ? tracker.steps : nil,
            allowHealth: tracker.canAskHealth ? { Task { await tracker.allowHealth() } } : nil,
            close: { withAnimation(.easeOut(duration: 0.3)) { showsHistory = false } }
        )
    }

    private func openSettings() {
        if let settings = URL(string: UIApplication.openSettingsURLString) { openURL(settings) }
    }

    private var walk: some View {
        WalkScreen(
            steps: tracker.steps,
            today: tracker.today,
            startedAt: tracker.startedAt,
            endedAt: tracker.endedAt,
            isWalking: tracker.isWalking,
            isPretend: tracker.isPretend,
            pace: tracker.pace,
            viewer: tracker.viewer,
            walkProblem: tracker.walkProblem,
            fixWalk: tracker.isMotionOff ? openSettings : nil,
            pairingProblem: tracker.pairingProblem,
            toggleWalk: {
                if tracker.isWalking {
                    tracker.endWalk()
                } else {
                    Task { await tracker.startWalk() }
                }
            },
            forgetPage: tracker.pageStatus == .unpaired ? nil : { isLeavingPage = true },
            forgetMac: tracker.macStatus == .unpaired ? nil : { isForgetting = true },
            scan: { isScanning = true },
            showHistory: { withAnimation(.easeOut(duration: 0.3)) { showsHistory = true } }
        )
    }
}
