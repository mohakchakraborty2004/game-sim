import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { PlatformerEngine } from '../core/engine';
import { formatActiveRuleBadges } from '../core/rules';
import type { EngineInput, EngineSnapshot, LevelBlueprint } from '../core/types';
import { useVoiceController } from '../hooks/useVoiceController';
import { mutateRules } from '../services/api';
import { SoundPlayer } from '../services/sound';
import { GameOverlay } from './GameOverlay';
import { MicPill } from './MicPill';

interface FeedItem {
  id: number;
  phrase: string;
  announcerLine: string;
  latencyMs: number;
}

const PRESET_CHIPS = [
  'Moon gravity',
  'Floor is lava',
  'Make everything bouncy',
  'Spawn 2 chasers',
  'Super speed',
  'Reset rules',
];

interface PlayScreenProps {
  imageDataUrl: string;
  blueprint: LevelBlueprint;
  apiBaseUrl: string;
  onExit: () => void;
}

export function PlayScreen({
  imageDataUrl,
  blueprint,
  apiBaseUrl,
  onExit,
}: PlayScreenProps) {
  const sfxRef = useRef<SoundPlayer | null>(null);
  const engineRef = useRef<PlatformerEngine | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const feedIdRef = useRef(1);

  const inputRef = useRef<EngineInput>({
    left: false,
    right: false,
    jumpPressed: false,
    jumpHeld: false,
  });

  if (!sfxRef.current) {
    sfxRef.current = new SoundPlayer();
  }
  if (!engineRef.current) {
    engineRef.current = new PlatformerEngine(blueprint, {
      worldWidth: 960,
      worldHeight: 600,
      onSound: (ev) => sfxRef.current?.play(ev),
    });
  }

  const [snapshot, setSnapshot] = useState<EngineSnapshot>(() =>
    engineRef.current!.getSnapshot()
  );
  const [muted, setMuted] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [lastMutateMs, setLastMutateMs] = useState<number | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const [mutateError, setMutateError] = useState<string | null>(null);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [showTextBar, setShowTextBar] = useState(false);
  const [typedPhrase, setTypedPhrase] = useState('');

  // Reset engine when blueprint changes
  useEffect(() => {
    const engine = new PlatformerEngine(blueprint, {
      worldWidth: 960,
      worldHeight: 600,
      onSound: (ev) => sfxRef.current?.play(ev),
    });
    engineRef.current = engine;
    setSnapshot(engine.getSnapshot());
  }, [blueprint]);

  useEffect(() => {
    sfxRef.current?.setMuted(muted);
  }, [muted]);

  // 60fps requestAnimationFrame loop + unmount cleanup
  useEffect(() => {
    let rafId = 0;
    let lastTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let mounted = true;

    const tick = (now: number) => {
      if (!mounted) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const engine = engineRef.current;
      if (engine) {
        engine.step(dt, inputRef.current);
        inputRef.current.jumpPressed = false;
        setSnapshot(engine.getSnapshot());
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      mounted = false;
      cancelAnimationFrame(rafId);
      abortRef.current?.abort();
      abortRef.current = null;
      sfxRef.current?.dispose();
    };
  }, []);

  // Keyboard support on Web (Arrow/WASD/Space + R to respawn)
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;

    const isField = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

    const onKeyDown = (e: KeyboardEvent) => {
      if (isField(e.target)) return;
      if (
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'Space'
      ) {
        e.preventDefault();
      }
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') inputRef.current.left = true;
      if (e.code === 'ArrowRight' || e.code === 'KeyD') inputRef.current.right = true;
      if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
        if (!inputRef.current.jumpHeld) {
          inputRef.current.jumpPressed = true;
        }
        inputRef.current.jumpHeld = true;
      }
      if (e.code === 'KeyR' && !e.metaKey && !e.ctrlKey) {
        engineRef.current?.respawnPlayer(false);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') inputRef.current.left = false;
      if (e.code === 'ArrowRight' || e.code === 'KeyD') inputRef.current.right = false;
      if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
        inputRef.current.jumpHeld = false;
      }
    };

    const onBlur = () => {
      inputRef.current.left = false;
      inputRef.current.right = false;
      inputRef.current.jumpHeld = false;
      inputRef.current.jumpPressed = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const dispatchMutation = useCallback(
    async (phrase: string) => {
      const clean = phrase.trim();
      const engine = engineRef.current;
      if (!clean || !engine) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setIsMutating(true);
      setMutateError(null);

      try {
        const res = await mutateRules(
          {
            phrase: clean,
            gameRules: engine.getRules(),
            objects: engine.getCompactObjects(),
          },
          { baseUrl: apiBaseUrl, signal: controller.signal }
        );
        if (controller.signal.aborted) return;

        setLastMutateMs(res.latencyMs);
        if (!res.ignored) {
          engine.applyMutation(res);
          setSnapshot(engine.getSnapshot());
          const item: FeedItem = {
            id: feedIdRef.current++,
            phrase: clean,
            announcerLine: res.announcerLine || 'World mutated!',
            latencyMs: res.latencyMs,
          };
          setFeed((prev) => [item, ...prev].slice(0, 3));
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setMutateError(err instanceof Error ? err.message : 'Rule mutation failed.');
      } finally {
        if (!controller.signal.aborted) {
          setIsMutating(false);
        }
      }
    },
    [apiBaseUrl]
  );

  const voice = useVoiceController({
    enabled: true,
    onPhrase: (phrase) => {
      void dispatchMutation(phrase);
    },
  });

  const needsFallbackBar = !voice.isSupported || voice.micDenied || showTextBar;
  const activeRuleBadges = formatActiveRuleBadges(snapshot.rules);

  const handleSubmitTyped = () => {
    const clean = typedPhrase.trim();
    if (!clean) return;
    setTypedPhrase('');
    void dispatchMutation(clean);
  };

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      {/* Minimal Top HUD */}
      <View style={styles.hudBar}>
        <View style={styles.hudLeft}>
          <Pressable onPress={onExit} style={styles.hudBtn}>
            <Text style={styles.hudBtnText}>← Scenes</Text>
          </Pressable>
          <Text style={styles.themeName} numberOfLines={1}>
            {blueprint.themeName}
          </Text>
          <View style={styles.visionBadge}>
            <Text style={styles.visionBadgeText}>Vision {blueprint.latencyMs}ms</Text>
          </View>
          {lastMutateMs !== null && (
            <View style={styles.mutateBadge}>
              <Text style={styles.mutateBadgeText}>Mutate {lastMutateMs}ms</Text>
            </View>
          )}
          {snapshot.stats.totalCollectibles > 0 && (
            <View style={styles.starBadge}>
              <Text style={styles.starBadgeText}>
                ★ {snapshot.stats.collected}/{snapshot.stats.totalCollectibles}
              </Text>
            </View>
          )}
          {snapshot.stats.enemyCount > 0 && (
            <View style={styles.enemyBadge}>
              <Text style={styles.enemyBadgeText}>
                Enemies {snapshot.stats.enemyCount}
              </Text>
            </View>
          )}
        </View>

        <View style={styles.hudRight}>
          <Pressable
            onPress={() => setShowTextBar((v) => !v)}
            style={[styles.hudBtn, needsFallbackBar && styles.hudBtnActive]}
          >
            <Text style={[styles.hudBtnText, needsFallbackBar && styles.hudBtnTextActive]}>
              Type
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setShowLabels((v) => !v)}
            style={[styles.hudBtn, showLabels && styles.hudBtnActive]}
          >
            <Text style={[styles.hudBtnText, showLabels && styles.hudBtnTextActive]}>
              Labels
            </Text>
          </Pressable>
          <Pressable onPress={() => setMuted((v) => !v)} style={styles.hudBtn}>
            <Text style={styles.hudBtnText}>{muted ? 'SFX Off' : 'SFX On'}</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              engineRef.current?.resetLevel(false);
              setFeed([]);
            }}
            style={styles.hudBtn}
          >
            <Text style={styles.hudBtnText}>Reset</Text>
          </Pressable>
        </View>
      </View>

      {/* Non-blocking voice warning */}
      {(!voice.isSupported || voice.micDenied) && (
        <View style={styles.warnBanner}>
          <Text style={styles.warnText}>
            {voice.micDenied
              ? 'Microphone permission denied — use the typed command bar or preset chips below.'
              : voice.unsupportedReason}
          </Text>
        </View>
      )}

      {mutateError && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>Mutation error: {mutateError}</Text>
        </View>
      )}

      {/* Active non-default rules */}
      {activeRuleBadges.length > 0 && (
        <View style={styles.ruleBadgeRow}>
          {activeRuleBadges.map((b) => (
            <View key={b} style={styles.ruleBadge}>
              <Text style={styles.ruleBadgeText}>{b}</Text>
            </View>
          ))}
        </View>
      )}

      {/* Playfield + Floating Overlays */}
      <View style={styles.stageWrap}>
        <GameOverlay
          imageDataUrl={imageDataUrl}
          snapshot={snapshot}
          showLabels={showLabels}
        />

        {/* Mutation feed (top-right, non-blocking) */}
        {feed.length > 0 && (
          <View pointerEvents="none" style={styles.feedStack}>
            {feed.map((item, idx) => (
              <View key={item.id} style={[styles.feedCard, idx > 0 && styles.feedCardDim]}>
                <Text style={styles.feedLine}>{item.announcerLine}</Text>
                <Text style={styles.feedMeta}>
                  “{item.phrase}” · {item.latencyMs}ms
                </Text>
              </View>
            ))}
          </View>
        )}

        {/* Victory overlay */}
        {snapshot.stats.won && (
          <View style={styles.winBannerWrap}>
            <View style={styles.winBanner}>
              <Text style={styles.winText}>★ Reached {blueprint.goal.label}!</Text>
              <Pressable
                onPress={() => engineRef.current?.resetLevel(true)}
                style={styles.winBtn}
              >
                <Text style={styles.winBtnText}>Play Again</Text>
              </Pressable>
            </View>
          </View>
        )}

        {/* Floating Mic Pill (bottom-center) */}
        <View pointerEvents="box-none" style={styles.micPillWrap}>
          <MicPill
            mode={voice.mode}
            onModeChange={voice.setMode}
            pttHeld={voice.pttHeld}
            onPttChange={voice.setPttHeld}
            isSupported={voice.isSupported}
            micDenied={voice.micDenied}
            isListening={voice.isListening}
            isMutating={isMutating}
            interimTranscript={voice.interimTranscript}
            audioLevel={voice.audioLevel}
          />
        </View>
      </View>

      {/* Touch Controls */}
      <View style={styles.controlsRow}>
        <View style={styles.dpadGroup}>
          <Pressable
            onPressIn={() => {
              inputRef.current.left = true;
            }}
            onPressOut={() => {
              inputRef.current.left = false;
            }}
            style={({ pressed }) => [styles.ctrlBtn, pressed && styles.ctrlBtnPressed]}
          >
            <Text style={styles.ctrlLabel}>◀</Text>
          </Pressable>
          <Pressable
            onPressIn={() => {
              inputRef.current.right = true;
            }}
            onPressOut={() => {
              inputRef.current.right = false;
            }}
            style={({ pressed }) => [styles.ctrlBtn, pressed && styles.ctrlBtnPressed]}
          >
            <Text style={styles.ctrlLabel}>▶</Text>
          </Pressable>
        </View>

        <Pressable
          onPressIn={() => {
            inputRef.current.jumpPressed = true;
            inputRef.current.jumpHeld = true;
          }}
          onPressOut={() => {
            inputRef.current.jumpHeld = false;
          }}
          style={({ pressed }) => [styles.jumpBtn, pressed && styles.jumpBtnPressed]}
        >
          <Text style={styles.jumpLabel}>▲ JUMP</Text>
        </Pressable>
      </View>

      {/* Fallback Typed Text Box + Preset Chips */}
      {needsFallbackBar && (
        <View style={styles.fallbackBox}>
          <View style={styles.inputRow}>
            <TextInput
              value={typedPhrase}
              onChangeText={setTypedPhrase}
              onSubmitEditing={handleSubmitTyped}
              placeholder='Type a rule command (e.g. "moon gravity", "floor is lava")…'
              placeholderTextColor="#71717a"
              returnKeyType="send"
              style={styles.textInput}
            />
            <Pressable
              disabled={!typedPhrase.trim() || isMutating}
              onPress={handleSubmitTyped}
              style={[
                styles.sendBtn,
                (!typedPhrase.trim() || isMutating) && styles.disabled,
              ]}
            >
              <Text style={styles.sendBtnText}>Apply</Text>
            </Pressable>
          </View>
          <View style={styles.chipRow}>
            {PRESET_CHIPS.map((chip) => (
              <Pressable
                key={chip}
                onPress={() => void dispatchMutation(chip)}
                style={styles.chip}
              >
                <Text style={styles.chipText}>{chip}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}

      {Platform.OS === 'web' && (
        <Text style={styles.webHint}>
          Web keyboard: Arrow / WASD + Space · R to respawn · Hold V in PTT mode
        </Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 10,
    paddingBottom: 24,
  },
  hudBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#27272a',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  hudLeft: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  hudRight: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  themeName: {
    color: '#f4f4f5',
    fontSize: 13,
    fontWeight: '700',
    maxWidth: 180,
  },
  hudBtn: {
    backgroundColor: '#27272a',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },
  hudBtnActive: {
    backgroundColor: '#f4f4f5',
  },
  hudBtnText: {
    color: '#d4d4d8',
    fontSize: 11,
    fontWeight: '600',
  },
  hudBtnTextActive: {
    color: '#09090b',
  },
  visionBadge: {
    backgroundColor: 'rgba(14, 165, 233, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.35)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  visionBadgeText: {
    color: '#7dd3fc',
    fontSize: 11,
    fontWeight: '600',
  },
  mutateBadge: {
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(52, 211, 153, 0.35)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  mutateBadgeText: {
    color: '#6ee7b7',
    fontSize: 11,
    fontWeight: '600',
  },
  starBadge: {
    backgroundColor: 'rgba(245, 158, 11, 0.18)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  starBadgeText: {
    color: '#fcd34d',
    fontSize: 11,
    fontWeight: '600',
  },
  enemyBadge: {
    backgroundColor: 'rgba(244, 63, 94, 0.18)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  enemyBadgeText: {
    color: '#fda4af',
    fontSize: 11,
    fontWeight: '600',
  },
  warnBanner: {
    backgroundColor: 'rgba(120, 53, 15, 0.32)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.35)',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  warnText: {
    color: '#fde68a',
    fontSize: 12,
  },
  errorBanner: {
    backgroundColor: 'rgba(136, 19, 55, 0.35)',
    borderWidth: 1,
    borderColor: 'rgba(244, 63, 94, 0.4)',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  errorText: {
    color: '#fecdd3',
    fontSize: 12,
  },
  ruleBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  ruleBadge: {
    backgroundColor: 'rgba(139, 92, 246, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.35)',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  ruleBadgeText: {
    color: '#ddd6fe',
    fontSize: 11,
    fontWeight: '600',
  },
  stageWrap: {
    width: '100%',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#27272a',
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: '#09090b',
  },
  feedStack: {
    position: 'absolute',
    top: 10,
    right: 10,
    maxWidth: 230,
    gap: 6,
  },
  feedCard: {
    backgroundColor: 'rgba(9, 9, 11, 0.84)',
    borderWidth: 1,
    borderColor: 'rgba(82, 82, 91, 0.75)',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  feedCardDim: {
    opacity: 0.72,
  },
  feedLine: {
    color: '#fcd34d',
    fontSize: 11,
    fontWeight: '700',
  },
  feedMeta: {
    color: '#a1a1aa',
    fontSize: 10,
  },
  winBannerWrap: {
    position: 'absolute',
    top: 12,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  winBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(9, 9, 11, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.6)',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  winText: {
    color: '#f4f4f5',
    fontSize: 13,
    fontWeight: '700',
  },
  winBtn: {
    backgroundColor: '#fbbf24',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  winBtnText: {
    color: '#09090b',
    fontSize: 11,
    fontWeight: '700',
  },
  micPillWrap: {
    position: 'absolute',
    bottom: 10,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 4,
  },
  dpadGroup: {
    flexDirection: 'row',
    gap: 10,
  },
  ctrlBtn: {
    width: 68,
    height: 54,
    borderRadius: 14,
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#3f3f46',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctrlBtnPressed: {
    backgroundColor: '#3f3f46',
  },
  ctrlLabel: {
    color: '#f4f4f5',
    fontSize: 20,
    fontWeight: '700',
  },
  jumpBtn: {
    paddingHorizontal: 28,
    height: 54,
    borderRadius: 14,
    backgroundColor: '#fbbf24',
    alignItems: 'center',
    justifyContent: 'center',
  },
  jumpBtnPressed: {
    backgroundColor: '#f59e0b',
  },
  jumpLabel: {
    color: '#09090b',
    fontSize: 15,
    fontWeight: '800',
  },
  fallbackBox: {
    backgroundColor: '#18181b',
    borderWidth: 1,
    borderColor: '#27272a',
    borderRadius: 12,
    padding: 10,
    gap: 8,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  textInput: {
    flex: 1,
    backgroundColor: '#09090b',
    borderWidth: 1,
    borderColor: '#3f3f46',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: '#f4f4f5',
    fontSize: 13,
  },
  sendBtn: {
    backgroundColor: '#fbbf24',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
  },
  sendBtnText: {
    color: '#09090b',
    fontSize: 12,
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.45,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    backgroundColor: '#09090b',
    borderWidth: 1,
    borderColor: '#3f3f46',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  chipText: {
    color: '#d4d4d8',
    fontSize: 11,
    fontWeight: '600',
  },
  webHint: {
    color: '#71717a',
    fontSize: 11,
    textAlign: 'center',
  },
});
