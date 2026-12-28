# Build Postline for iPhone

The iPhone app opens Postline's responsive workspace in a Craft window (iOS 17.0
or later). Your workspace server stores drafts and connections, runs the
scheduler, and sends posts while the app is closed.

## Run it in Xcode

Follow the [source setup steps](../README.md#getting-started) on a Mac with
Xcode and an iOS 17+ simulator runtime. From the project directory, use Buddy
to install the iOS build tools and generate the Xcode project.

```bash
./buddy setup:ios
./buddy build:ios
open storage/framework/mobile/ios/Postline.xcodeproj
```

Select the Postline scheme and an iPhone simulator, then choose **Product >
Run**.

## Connect to your workspace

Deploy Postline using the [self-hosting guide](self-hosting.md). On first
launch, the iPhone app prompts for your workspace HTTPS address (for example,
`https://postline.example.org`), verifies `/api/postline/workspace/connection`,
and opens Composer in isolated WebKit storage for that host.

Your chosen workspace persists across relaunches, and you can switch to another
workspace inside the app without rebuilding in Xcode.
