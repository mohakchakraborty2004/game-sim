import React, { useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { rasterizeDoodleToPngDataUrl, type DoodleStroke } from '../utils/pngCanvas';

const COLORS = ['#f8fafc', '#22d3ee', '#a855f7', '#fbbf24', '#fb7185', '#34d399'];
const BG_COLOR = '#0f172a';

interface DoodlePadProps {
  disabled?: boolean;
  onSubmit: (pngDataUrl: string) => void;
}

function strokeToSvgPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    const p = points[0];
    return `M ${p.x.toFixed(1)} ${p.y.toFixed(1)} L ${(p.x + 0.5).toFixed(1)} ${(p.y + 0.5).toFixed(1)}`;
  }
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    d += ` L ${points[i].x.toFixed(1)} ${points[i].y.toFixed(1)}`;
  }
  return d;
}

export function DoodlePad({ disabled, onSubmit }: DoodlePadProps) {
  const [strokes, setStrokes] = useState<DoodleStroke[]>([]);
  const [brushColor, setBrushColor] = useState(COLORS[0]);
  const [brushWidth, setBrushWidth] = useState(8);
  const [eraser, setEraser] = useState(false);
  const [padSize, setPadSize] = useState({ width: 320, height: 200 });

  const colorRef = useRef(brushColor);
  colorRef.current = brushColor;
  const widthRef = useRef(brushWidth);
  widthRef.current = brushWidth;
  const eraserRef = useRef(eraser);
  eraserRef.current = eraser;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt) => {
          const { locationX, locationY } = evt.nativeEvent;
          const stroke: DoodleStroke = {
            color: eraserRef.current ? BG_COLOR : colorRef.current,
            width: eraserRef.current ? widthRef.current * 2.2 : widthRef.current,
            points: [{ x: locationX, y: locationY }],
          };
          setStrokes((prev) => [...prev, stroke]);
        },
        onPanResponderMove: (evt) => {
          const { locationX, locationY } = evt.nativeEvent;
          setStrokes((prev) => {
            if (prev.length === 0) return prev;
            const last = prev[prev.length - 1];
            const prevPt = last.points[last.points.length - 1];
            if (prevPt && Math.hypot(locationX - prevPt.x, locationY - prevPt.y) < 2) {
              return prev;
            }
            const updated: DoodleStroke = {
              ...last,
              points: [...last.points, { x: locationX, y: locationY }],
            };
            return [...prev.slice(0, -1), updated];
          });
        },
      }),
    []
  );

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 10 && height > 10) {
      setPadSize({ width, height });
    }
  };

  const handlePlay = () => {
    const dataUrl = rasterizeDoodleToPngDataUrl(strokes, padSize.width, padSize.height, 360, 225);
    onSubmit(dataUrl);
  };

  return (
    <View style={styles.container}>
      <View style={styles.toolbar}>
        <View style={styles.swatches}>
          {COLORS.map((c) => (
            <Pressable
              key={c}
              onPress={() => {
                setBrushColor(c);
                setEraser(false);
              }}
              style={[
                styles.swatch,
                { backgroundColor: c },
                !eraser && brushColor === c && styles.swatchActive,
              ]}
            />
          ))}
          <Pressable
            onPress={() => setEraser((v) => !v)}
            style={[styles.toolBtn, eraser && styles.toolBtnActive]}
          >
            <Text style={[styles.toolBtnText, eraser && styles.toolBtnTextActive]}>Eraser</Text>
          </Pressable>
          <Pressable
            onPress={() => setBrushWidth((w) => (w === 6 ? 12 : w === 12 ? 18 : 6))}
            style={styles.toolBtn}
          >
            <Text style={styles.toolBtnText}>Size {brushWidth}</Text>
          </Pressable>
        </View>

        <View style={styles.actions}>
          <Pressable onPress={() => setStrokes([])} style={styles.toolBtn}>
            <Text style={styles.toolBtnText}>Clear</Text>
          </Pressable>
          <Pressable
            disabled={disabled || strokes.length === 0}
            onPress={handlePlay}
            style={[
              styles.playBtn,
              (disabled || strokes.length === 0) && styles.btnDisabled,
            ]}
          >
            <Text style={styles.playBtnText}>Play Doodle →</Text>
          </Pressable>
        </View>
      </View>

      <View
        style={styles.canvasBox}
        onLayout={handleLayout}
        {...panResponder.panHandlers}
      >
        <Svg width="100%" height="100%">
          {strokes.map((s, idx) => (
            <Path
              key={idx}
              d={strokeToSvgPath(s.points)}
              stroke={s.color}
              strokeWidth={s.width}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          ))}
        </Svg>
        {strokes.length === 0 && (
          <View pointerEvents="none" style={styles.placeholder}>
            <Text style={styles.placeholderText}>
              Draw platforms, trampolines, hazards, or a goal here
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 10,
  },
  toolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  swatches: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  swatch: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#3f3f46',
  },
  swatchActive: {
    borderColor: '#ffffff',
    transform: [{ scale: 1.12 }],
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  toolBtn: {
    backgroundColor: '#27272a',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  toolBtnActive: {
    backgroundColor: '#f4f4f5',
  },
  toolBtnText: {
    color: '#d4d4d8',
    fontSize: 12,
    fontWeight: '600',
  },
  toolBtnTextActive: {
    color: '#09090b',
  },
  playBtn: {
    backgroundColor: '#fbbf24',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
  },
  playBtnText: {
    color: '#09090b',
    fontSize: 12,
    fontWeight: '700',
  },
  btnDisabled: {
    opacity: 0.45,
  },
  canvasBox: {
    width: '100%',
    aspectRatio: 16 / 10,
    backgroundColor: BG_COLOR,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#3f3f46',
    overflow: 'hidden',
    position: 'relative',
  },
  placeholder: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  placeholderText: {
    color: '#64748b',
    fontSize: 13,
    textAlign: 'center',
  },
});
