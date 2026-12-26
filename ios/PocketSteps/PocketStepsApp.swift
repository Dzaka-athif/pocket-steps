import SwiftUI

@main
struct PocketStepsApp: App {
    @State private var tracker = WalkTracker()

    var body: some Scene {
        WindowGroup {
            ContentView(tracker: tracker)
        }
    }
}
