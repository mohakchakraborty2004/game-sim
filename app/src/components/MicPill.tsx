import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { VoiceMode } from '../hooks/useVoiceController';

interface MicPillProps {
  mode: VoiceMode;
  onModeChange: (mode: VoiceMode) => void;
  pttHeld: boolean;
  onPttChange: (held: boolean) => void;
  isSupported: boolean;
  micDenied: boolean;
  isListening: boolean;
  isMutating: boolean;
  interimTranscript: string;
  audioLevel: number;
}

const BAR_WEIGHTS = [0.45, 0.85, 1.0, 0.7, 0.5];

export function MicPill({
  mode,
  onModeChange,
  pttHeld,
  onPttChange,
  isSupported,
  micDenied,
  isListening,
  isMutating,
  interimTranscript,
  audioLevel,
}: MicPillProps) {
  const statusText = !isSupported
    ? 'Voice unavailable — use bar below'
    : micDenied
      ? 'Mic denied — use bar below'
      : isMutating
        ? 'Applying mutation…'
        : interimTranscript
          ? `“${interimTranscript}”`
          : mode === 'mute'
            ? 'Mic muted'
            : mode === 'ptt'
              ? pttHeld
                ? 'Listening…'
                : 'Hold PTT to speak'
              : isListening
                ? 'Listening — speak a rule…'
                : 'Starting mic…';

  return (
    <View style={styles.pill}>
      {/* Live level bars */}
      <View style={styles.meter}>
        {BAR_WEIGHTS.map((weight, idx) => {
          const activeLevel = isListening ? Math.max(0.18, audioLevel * weight) : 0.14;
          return (
            <View
              key={idx}
              style={[
                styles.bar,
                {
                  height: Math.round(4 + activeLevel * 14),
                  backgroundColor: isMutating
                    ? '#fbbf24'
                    : isListening
                      ? '#34d399'
                      : '#52525b',
                },
              ]}
            />
          );
        })}
      </View>

      {/* Live transcript or status */}
      <Text numberOfLines={1} style={styles.transcript}>
        {statusText}
      </Text>

      {/* PTT hold button when in PTT mode */}
      {isSupported && !micDenied && mode === 'ptt' && (
        <Pressable
          onPressIn={() => onPttChange(true)}
          onPressOut={() => onPttChange(false)}
          style={[styles.pttBtn, pttHeld && styles.pttBtnActive]}
        >
          <Text style={[styles.pttText, pttHeld && styles.pttTextActive]}>
            {pttHeld ? 'REC' : 'HOLD'}
          </Text>
        </Pressable>
      )}

      {/* Mode toggle */}
      {isSupported && !micDenied && (
        <View style={styles.modeGroup}>
          {(
            [
              { id: 'live', label: 'Live' },
              { id: 'ptt', label: 'PTT' },
              { id: 'mute', label: 'Mute' },
            ] as const
          ).map((item) => {
            const active = mode === item.id;
            return (
              <Pressable
                key={item.id}
                onPress={() => onModeChange(item.id)}
                style={[
                  styles.modeBtn,
                  active && (item.id === 'mute' ? styles.modeBtnMuted : styles.modeBtnActive),
                ]}
              >
                <Text
                  style={[
                    styles.modeText,
                    active && item.id !== 'mute' && styles.modeTextActive,
                    active && item.id === 'mute' && styles.modeTextMuted,
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(9, 9, 11, 0.9)',
    borderWidth: 1,
    borderColor: 'rgba(82, 82, 91, 0.85)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    maxWidth: '96%',
  },
  meter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2.5,
    height: 18,
  },
  bar: {
    width: 3,
    borderRadius: 2,
  },
  transcript: {
    color: '#e4e4e7',
    fontSize: 12,
    fontWeight: '500',
    flexShrink: 1,
    maxWidth: 210,
  },
  pttBtn: {
    backgroundColor: '#27272a',
    borderWidth: 1,
    borderColor: '#52525b',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  pttBtnActive: {
    backgroundColor: '#ef4444',
    borderColor: '#fca5a5',
  },
  pttText: {
    color: '#e4e4e7',
    fontSize: 10,
    fontWeight: '700',
  },
  pttTextActive: {
    color: '#ffffff',
  },
  modeGroup: {
    flexDirection: 'row',
    backgroundColor: '#18181b',
    borderRadius: 999,
    padding: 2,
    gap: 2,
  },
  modeBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
  },
  modeBtnActive: {
    backgroundColor: '#34d399',
  },
  modeBtnMuted: {
    backgroundColor: '#3f3f46',
  },
  modeText: {
    color: '#a1a1aa',
    fontSize: 10,
    fontWeight: '700',
  },
  modeTextActive: {
    color: '#09090b',
  },
  modeTextMuted: {
    color: '#f4f4f5',
  },
});
