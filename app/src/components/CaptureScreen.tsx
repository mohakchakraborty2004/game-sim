import React, { useMemo, useRef, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { SAMPLE_SCENES } from '../data/sampleScenes';
import { DoodlePad } from './DoodlePad';

type InputTab = 'samples' | 'camera' | 'picker' | 'doodle';

interface CaptureScreenProps {
  isAnalyzing: boolean;
  onImageReady: (dataUrl: string, sceneHint?: string) => void;
}

export function CaptureScreen({ isAnalyzing, onImageReady }: CaptureScreenProps) {
  const [tab, setTab] = useState<InputTab>('samples');
  const [localError, setLocalError] = useState<string | null>(null);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView | null>(null);
  const [capturing, setCapturing] = useState(false);

  const sampleItems = useMemo(
    () =>
      SAMPLE_SCENES.map((s) => ({
        ...s,
        dataUrl: s.getDataUrl(),
      })),
    []
  );

  const handleSnapPhoto = async () => {
    if (!cameraRef.current || capturing || isAnalyzing) return;
    setLocalError(null);
    setCapturing(true);
    try {
      const pic = await cameraRef.current.takePictureAsync({
        base64: true,
        quality: 0.72,
      });
      if (!pic?.base64) {
        setLocalError('Could not capture photo base64 data. Try Photo Picker or Samples.');
        return;
      }
      onImageReady(`data:image/jpeg;base64,${pic.base64}`);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Camera capture failed.');
    } finally {
      setCapturing(false);
    }
  };

  const handlePickPhoto = async () => {
    if (isAnalyzing) return;
    setLocalError(null);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.75,
        base64: true,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      if (asset.base64) {
        const mime = asset.mimeType && asset.mimeType.startsWith('image/')
          ? asset.mimeType
          : 'image/jpeg';
        onImageReady(`data:${mime};base64,${asset.base64}`);
        return;
      }
      if (asset.uri?.startsWith('data:image/')) {
        onImageReady(asset.uri);
        return;
      }
      setLocalError('Selected image did not include base64 data.');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Photo picker failed.');
    }
  };

  const tabs: Array<{ id: InputTab; label: string }> = [
    { id: 'samples', label: 'Samples' },
    { id: 'camera', label: 'Camera' },
    { id: 'picker', label: 'Photo Picker' },
    { id: 'doodle', label: 'Doodle' },
  ];

  return (
    <ScrollView contentContainerStyle={styles.scrollContent}>
      <View style={styles.tabRow}>
        {tabs.map((t) => (
          <Pressable
            key={t.id}
            disabled={isAnalyzing}
            onPress={() => {
              setLocalError(null);
              setTab(t.id);
            }}
            style={[styles.tabBtn, tab === t.id && styles.tabBtnActive]}
          >
            <Text style={[styles.tabText, tab === t.id && styles.tabTextActive]}>
              {t.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {localError && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{localError}</Text>
        </View>
      )}

      {tab === 'samples' && (
        <View style={styles.sampleGrid}>
          {sampleItems.map((scene) => (
            <Pressable
              key={scene.id}
              disabled={isAnalyzing}
              onPress={() => onImageReady(scene.dataUrl, scene.hint)}
              style={styles.sampleCard}
            >
              <View style={styles.sampleImgWrap}>
                <Image
                  source={{ uri: scene.dataUrl }}
                  style={styles.sampleImg}
                  resizeMode="cover"
                />
                <View style={styles.sampleBadge}>
                  <Text style={styles.sampleBadgeText}>Play Sample →</Text>
                </View>
              </View>
              <View style={styles.sampleMeta}>
                <Text style={styles.sampleTitle}>{scene.name}</Text>
                <Text style={styles.sampleDesc}>{scene.description}</Text>
              </View>
            </Pressable>
          ))}
        </View>
      )}

      {tab === 'camera' && (
        <View style={styles.panel}>
          {!cameraPermission ? (
            <Text style={styles.mutedText}>Checking camera permission…</Text>
          ) : !cameraPermission.granted ? (
            <View style={styles.centeredBox}>
              <Text style={styles.mutedText}>
                Camera access is needed to snap a photo of your surroundings.
              </Text>
              <Pressable
                onPress={() => void requestCameraPermission()}
                style={styles.primaryBtn}
              >
                <Text style={styles.primaryBtnText}>Allow Camera</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.cameraWrap}>
              <View style={styles.cameraFrame}>
                <CameraView ref={cameraRef} style={styles.camera} facing="back" />
              </View>
              <Pressable
                disabled={capturing || isAnalyzing}
                onPress={() => void handleSnapPhoto()}
                style={[styles.primaryBtn, (capturing || isAnalyzing) && styles.disabled]}
              >
                <Text style={styles.primaryBtnText}>
                  {capturing ? 'Snapping…' : 'Snap & Build Level'}
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      )}

      {tab === 'picker' && (
        <View style={[styles.panel, styles.centeredBox]}>
          <Text style={styles.panelHeading}>Pick a photo from your device</Text>
          <Text style={styles.mutedText}>
            Desk, kitchen counter, room, or notebook sketch — objects become playable hitboxes.
          </Text>
          <Pressable
            disabled={isAnalyzing}
            onPress={() => void handlePickPhoto()}
            style={[styles.primaryBtn, isAnalyzing && styles.disabled]}
          >
            <Text style={styles.primaryBtnText}>Choose Photo</Text>
          </Pressable>
        </View>
      )}

      {tab === 'doodle' && (
        <View style={styles.panel}>
          <DoodlePad
            disabled={isAnalyzing}
            onSubmit={(pngDataUrl) => onImageReady(pngDataUrl, 'hand-drawn platformer doodle')}
          />
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    gap: 14,
    paddingBottom: 24,
  },
  tabRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#27272a',
    paddingBottom: 12,
  },
  tabBtn: {
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#27272a',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  tabBtnActive: {
    backgroundColor: '#f4f4f5',
    borderColor: '#f4f4f5',
  },
  tabText: {
    color: '#a1a1aa',
    fontSize: 13,
    fontWeight: '600',
  },
  tabTextActive: {
    color: '#09090b',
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
  sampleGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  sampleCard: {
    flexGrow: 1,
    flexBasis: 280,
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#27272a',
    borderRadius: 14,
    overflow: 'hidden',
  },
  sampleImgWrap: {
    width: '100%',
    aspectRatio: 16 / 10,
    backgroundColor: '#09090b',
    position: 'relative',
  },
  sampleImg: {
    width: '100%',
    height: '100%',
  },
  sampleBadge: {
    position: 'absolute',
    right: 10,
    top: 10,
    backgroundColor: 'rgba(9, 9, 11, 0.85)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  sampleBadgeText: {
    color: '#fcd34d',
    fontSize: 11,
    fontWeight: '700',
  },
  sampleMeta: {
    padding: 12,
    gap: 3,
  },
  sampleTitle: {
    color: '#f4f4f5',
    fontSize: 14,
    fontWeight: '700',
  },
  sampleDesc: {
    color: '#a1a1aa',
    fontSize: 12,
  },
  panel: {
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#27272a',
    borderRadius: 14,
    padding: 16,
  },
  centeredBox: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    minHeight: 220,
  },
  panelHeading: {
    color: '#f4f4f5',
    fontSize: 15,
    fontWeight: '700',
  },
  mutedText: {
    color: '#a1a1aa',
    fontSize: 13,
    textAlign: 'center',
    maxWidth: 360,
  },
  cameraWrap: {
    alignItems: 'center',
    gap: 12,
  },
  cameraFrame: {
    width: '100%',
    maxWidth: 560,
    aspectRatio: 16 / 10,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#09090b',
  },
  camera: {
    width: '100%',
    height: '100%',
  },
  primaryBtn: {
    backgroundColor: '#fbbf24',
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 10,
  },
  primaryBtnText: {
    color: '#09090b',
    fontSize: 13,
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.5,
  },
});
