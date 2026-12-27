import SwiftUI

struct ContentView: View {
    let tracker: WalkTracker
    @Environment(\.scenePhase) private var phase
    @State private var pairing: PairingCode?
    @State private var isAsking = false
    @State private var isUnreadable = false
    @State private var isForgetting = false
    @State private var showsHistory = false

    var body: some View {
        ZStack {
            if showsHistory { history.transition(.opacity) } else { walk.transition(.opacity) }
        }
        .background(Theme.night)
        .task { tracker.connect() }
        .onChange(of: phase, initial: true) { if phase == .active { tracker.readHistory() } }
        .onOpenURL { link in
            pairing = PairingCode(link: link)
            isAsking = pairing != nil
            isUnreadable = pairing == nil
        }
        // Any website could open a link like this, so always ask.
        .alert("Send your steps to \(pairing?.mac.name ?? "this Mac")?", isPresented: $isAsking, presenting: pairing) { pairing in
            Button("Connect") { tracker.pair(pairing) }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("Only connect if you just scanned the code on your own Mac.")
        }
        .confirmationDialog("Stop sending steps to this Mac?", isPresented: $isForgetting, titleVisibility: .visible) {
            Button("Forget this Mac", role: .destructive) { tracker.forgetMac() }
        } message: {
            Text("To connect again, scan the code on your Mac.")
        }
        .alert("That code didn't work", isPresented: $isUnreadable) {
            Button("OK") {}
        } message: {
            Text("Scan the code on the Pocket Steps page on your Mac. If it's the right one, update this app.")
        }
    }

    private var history: some View {
        HistoryScreen(
            history: tracker.today.flatMap { today in tracker.history?.adding(today: today) } ?? tracker.history,
            liveSteps: tracker.isWalking ? tracker.steps : nil,
            allowHealth: tracker.canAskHealth ? { Task { await tracker.allowHealth() } } : nil,
            close: { withAnimation(.easeOut(duration: 0.3)) { showsHistory = false } }
        )
    }

    private var walk: some View {
        WalkScreen(
            steps: tracker.steps,
            today: tracker.today,
            startedAt: tracker.startedAt,
            endedAt: tracker.endedAt,
            isWalking: tracker.isWalking,
            pace: tracker.pace,
            mac: tracker.macStatus,
            walkProblem: tracker.walkProblem,
            pairingProblem: tracker.pairingProblem,
            toggleWalk: {
                if tracker.isWalking {
                    tracker.endWalk()
                } else {
                    Task { await tracker.startWalk() }
                }
            },
            forgetMac: { isForgetting = true },
            showHistory: { withAnimation(.easeOut(duration: 0.3)) { showsHistory = true } }
        )
    }
}
