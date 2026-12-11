# Offline Mode & Connectivity

The mobile app checks connectivity in the native layer rather than relying only on the WebView's browser APIs.

## Implementation Details (`WebAppScreen.tsx`)

### Detection

The app uses `@react-native-community/netinfo` and treats `isConnected === false` as offline. This is a connectivity check, not VPN or proxy detection.

### Error Handling

When the device is offline or the WebView reports a load error, the native app displays one connection-error screen. It asks users to check internet access and, if they are connected through a VPN or proxy, to try disabling it. VPN and proxy use are not detected by the app.

### Recovery (`Retry`)

The retry button refreshes the native connectivity status with `NetInfo.fetch()`. If connectivity is available, it retries loading the WebView. Connectivity restoration also triggers the existing automatic retry behavior when a WebView error is present.
