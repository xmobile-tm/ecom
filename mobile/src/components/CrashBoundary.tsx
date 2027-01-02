import { RefreshCw } from 'lucide-react-native';
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { resolveLocale } from '../i18n/locale';
import { getStrings } from '../i18n/strings';
import { breadcrumb, reportError } from '../lib/crashlytics';

type Props = { children: React.ReactNode };
type State = { failed: boolean; attempt: number };

/**
 * Catches a render error in the app's own screens, reports it, and offers a
 * fresh mount instead of the blank screen React leaves behind. Errors inside
 * the web page never reach here; they come over the bridge as WEB_ERROR.
 *
 * It sits above WebAppScreen, so it can't see the language the user picked
 * there; the phone's language is close enough for a screen this rare.
 */
export default class CrashBoundary extends React.Component<Props, State> {
  state: State = { failed: false, attempt: 0 };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    if (info.componentStack) {
      breadcrumb(`component stack: ${info.componentStack.slice(0, 2000)}`);
    }
    reportError(error);
  }

  private restart = () => {
    this.setState(state => ({ failed: false, attempt: state.attempt + 1 }));
  };

  render() {
    if (!this.state.failed) {
      return (
        <React.Fragment key={this.state.attempt}>
          {this.props.children}
        </React.Fragment>
      );
    }

    const t = getStrings(resolveLocale(null)).app;
    return (
      <View style={styles.container}>
        <Text style={styles.title}>{t.appErrorTitle}</Text>
        <Text style={styles.body}>{t.appErrorBody}</Text>
        <TouchableOpacity
          activeOpacity={0.85}
          style={styles.button}
          onPress={this.restart}
        >
          <RefreshCw width={18} height={18} color="#ffffff" />
          <Text style={styles.buttonText}>{t.retry}</Text>
        </TouchableOpacity>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#ffffff',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 40,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    color: '#17161D',
    marginBottom: 10,
    textAlign: 'center',
  },
  body: {
    fontSize: 15,
    lineHeight: 23,
    color: '#8B8A98',
    textAlign: 'center',
    marginBottom: 26,
  },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 52,
    paddingHorizontal: 34,
    borderRadius: 15,
    backgroundColor: '#20166E',
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
});
