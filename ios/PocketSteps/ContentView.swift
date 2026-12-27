import SwiftUI

struct ContentView: View {
    let tracker: WalkTracker
    @Environment(\.scenePhase) private var phase
    @State private var pairing: PairingCode?
    @State private var isAsking = false
    @State private var isUnreadable = false
    @State private var isForgetting = false

    var body: some View {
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
            addHistory: tracker.canAddHistory ? { Task { await tracker.addHistory() } } : nil
        )
        .task { tracker.connect() }
        .onChange(of: phase) { if phase == .active { tracker.sendHistory() } }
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
}
