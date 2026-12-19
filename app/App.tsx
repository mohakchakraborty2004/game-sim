import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import type { HealthResponse, LevelBlueprint } from './src/core/types';
import { CaptureScreen } from './src/components/CaptureScreen';
import { PlayScreen } from './src/components/PlayScreen';
import {
  analyzeScene,
  fetchHealth,
  getApiBaseUrl,
  isApiUrlConfigured,
} from './src/services/api';

export default function App() {
  const apiBaseUrl = getApiBaseUrl();
  const missingNativeApiUrl = Platform.OS !== 'web' && !isApiUrlConfigured();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthOffline, setHealthOffline] = useState(false);

  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [blueprint, setBlueprint] = useState<LevelBlueprint | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (missingNativeApiUrl) {
      console.warn(
        `[Snap & Play] EXPO_PUBLIC_API_URL is not set; defaulting to ${apiBaseUrl}, which will not reach your host machine from a physical device or Android emulator.`
      );
    }
    const controller = new AbortController();
    fetchHealth(apiBaseUrl, controller.signal)
      .then((h) => {
        setHealth(h);
        setHealthOffline(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setHealthOffline(true);
        }
      });

    return () => {
      controller.abort();
      abortRef.current?.abort();
    };
  }, [apiBaseUrl, missingNativeApiUrl]);

  const handleImageReady = async (dataUrl: string, sceneHint?: string) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setError(null);
    setIsAnalyzing(true);
    setImageDataUrl(dataUrl);

    try {
      const result = await analyzeScene(dataUrl, {
        baseUrl: apiBaseUrl,
        sceneHint,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setBlueprint(result);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setError(
        err instanceof Error
          ? err.message
          : `Failed to reach API at ${apiBaseUrl}. Is the shared server running?`
      );
      setImageDataUrl(null);
    } finally {
      if (!controller.signal.aborted) {
        setIsAnalyzing(false);
      }
    }
  };

  const handleExitPlay = () => {
    setBlueprint(null);
    setImageDataUrl(null);
    setError(null);
  };

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style="light" />
        <View style={styles.page}>
          {/* Minimal header */}
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>Snap &amp; Play</Text>
              <Text style={styles.subtitle}>
                Photo or doodle → live voice-mutable 2D platformer
              </Text>
            </View>
            <View style={styles.apiPill}>
              <View
                style={[
                  styles.dot,
                  health
                    ? styles.dotOk
                    : healthOffline
                      ? styles.dotErr
                      : styles.dotIdle,
                ]}
              />
              <Text style={styles.apiText} numberOfLines={1}>
                {health?.mockApis || health?.mockMode
                  ? 'API Mock'
                  : health
                    ? 'API Ready'
                    : healthOffline
                      ? 'API Offline'
                      : 'Checking API'}
              </Text>
            </View>
          </View>

          {missingNativeApiUrl && !blueprint && (
            <View style={styles.warnBox}>
              <Text style={styles.warnText}>
                EXPO_PUBLIC_API_URL is unset (defaulting to {apiBaseUrl}). On a physical device set
                it to your computer&apos;s LAN IP (or http://10.0.2.2:8787 on Android emulator, or an
                HTTPS tunnel if Android blocks cleartext HTTP).
              </Text>
            </View>
          )}

          {healthOffline && !missingNativeApiUrl && !blueprint && (
            <View style={styles.warnBox}>
              <Text style={styles.warnText}>
                Could not reach shared server at {apiBaseUrl}. Start the backend (or set
                EXPO_PUBLIC_API_URL to your computer&apos;s LAN IP on a physical device).
              </Text>
            </View>
          )}

          {error && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}

          {isAnalyzing && (
            <View style={styles.loadingCard}>
              <ActivityIndicator size="large" color="#fbbf24" />
              <Text style={styles.loadingTitle}>Analyzing scene &amp; building level…</Text>
              <Text style={styles.loadingSub}>
                Mapping objects to hitboxes, spawn, and reachable goal
              </Text>
            </View>
          )}

          {!isAnalyzing && !blueprint && (
            <CaptureScreen
              isAnalyzing={isAnalyzing}
              onImageReady={(url, hint) => void handleImageReady(url, hint)}
            />
          )}

          {!isAnalyzing && blueprint && imageDataUrl && (
            <PlayScreen
              imageDataUrl={imageDataUrl}
              blueprint={blueprint}
              apiBaseUrl={apiBaseUrl}
              onExit={handleExitPlay}
            />
          )}
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#09090b',
  },
  page: {
    flex: 1,
    width: '100%',
    maxWidth: 960,
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingTop: 12,
    gap: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  title: {
    color: '#fafafa',
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  subtitle: {
    color: '#a1a1aa',
    fontSize: 12,
  },
  apiPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#27272a',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  dotOk: {
    backgroundColor: '#34d399',
  },
  dotErr: {
    backgroundColor: '#fb7185',
  },
  dotIdle: {
    backgroundColor: '#fbbf24',
  },
  apiText: {
    color: '#d4d4d8',
    fontSize: 11,
    fontWeight: '600',
  },
  warnBox: {
    backgroundColor: 'rgba(120, 53, 15, 0.3)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.4)',
    borderRadius: 10,
    padding: 10,
  },
  warnText: {
    color: '#fde68a',
    fontSize: 12,
  },
  errorBox: {
    backgroundColor: 'rgba(136, 19, 55, 0.35)',
    borderWidth: 1,
    borderColor: 'rgba(244, 63, 94, 0.45)',
    borderRadius: 10,
    padding: 10,
  },
  errorText: {
    color: '#fecdd3',
    fontSize: 12,
  },
  loadingCard: {
    minHeight: 280,
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#27272a',
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    padding: 24,
  },
  loadingTitle: {
    color: '#f4f4f5',
    fontSize: 14,
    fontWeight: '700',
  },
  loadingSub: {
    color: '#a1a1aa',
    fontSize: 12,
    textAlign: 'center',
  },
});
