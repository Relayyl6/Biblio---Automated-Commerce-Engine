import { useCallback, useEffect, useRef, useState } from 'react';
import { Dimensions, Keyboard, LayoutChangeEvent, Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

interface UseKeyboardBottomInsetOptions {
  /** Extra padding below the docked bar when keyboard is closed (at least insets.bottom). */
  closedMinPadding?: number;
  /** Breathing room (dp) between top edge of keyboard and bottom of docked bar when open. */
  openPadding?: number;
  /** Optional callback triggered whenever the keyboard opens/resizes upward. */
  onKeyboardShow?: (effectiveHeight: number) => void;
}

/**
 * Reliable cross-mode keyboard bottom clearance for Android (Edge-to-Edge & adjustPan/adjustResize)
 * and iOS. Prevents Android Edge-to-Edge nav bar insets (`insets.bottom`) or predictive strips
 * from leaving the bottom slice of an input bar hidden behind the keyboard, while avoiding double
 * padding if `adjustResize` shrinks the root container.
 */
export function useKeyboardBottomInset(options: UseKeyboardBottomInsetOptions = {}) {
  const { closedMinPadding = 8, openPadding = 10, onKeyboardShow } = options;
  const insets = useSafeAreaInsets();

  const containerRef = useRef<View | null>(null);
  const stableBottomInsetRef = useRef(0);
  const closedHeightRef = useRef(0);
  const keyboardVisibleRef = useRef(false);
  const onShowRef = useRef(onKeyboardShow);
  onShowRef.current = onKeyboardShow;

  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [androidExtraPadding, setAndroidExtraPadding] = useState(0);

  // Cache bottom safe-area inset while keyboard is closed (since Android often drops
  // insets.bottom to 0 while the IME is visible even though endCoordinates omits it).
  useEffect(() => {
    if (!keyboardVisible && insets.bottom > 0) {
      stableBottomInsetRef.current = Math.max(stableBottomInsetRef.current, insets.bottom);
    }
  }, [insets.bottom, keyboardVisible]);

  const onContainerLayout = useCallback((e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    if (!keyboardVisibleRef.current && h > 0) {
      closedHeightRef.current = Math.max(closedHeightRef.current, h);
    }
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') {
      const showSub = Keyboard.addListener('keyboardWillShow', () => {
        keyboardVisibleRef.current = true;
        setKeyboardVisible(true);
        onShowRef.current?.(0);
      });
      const hideSub = Keyboard.addListener('keyboardWillHide', () => {
        keyboardVisibleRef.current = false;
        setKeyboardVisible(false);
      });
      return () => {
        showSub.remove();
        hideSub.remove();
      };
    }

    const handleAndroidKeyboard = (event: any) => {
      const coords = event?.endCoordinates;
      const reportedHeight = Math.max(0, Number(coords?.height || 0));
      const kbScreenY = Number(coords?.screenY || 0);

      if (reportedHeight <= 0) return;

      keyboardVisibleRef.current = true;
      setKeyboardVisible(true);

      const navInset = Math.max(stableBottomInsetRef.current, insets.bottom);
      const immediateEstimate = reportedHeight + navInset + openPadding;
      setAndroidExtraPadding((prev) => (Math.abs(prev - immediateEstimate) > 2 ? immediateEstimate : prev));

      const applyMeasured = (winY: number, winH: number) => {
        if (!keyboardVisibleRef.current) return;
        // Detect if OS adjustResize already shrank the root container significantly
        if (closedHeightRef.current > 0 && winH > 0) {
          const containerShrink = closedHeightRef.current - winH;
          if (containerShrink >= reportedHeight * 0.45) {
            setAndroidExtraPadding(openPadding);
            onShowRef.current?.(openPadding);
            return;
          }
        }

        const fallbackScreenH = Dimensions.get('screen').height;
        const containerBottom = winH > 0 ? winY + winH : fallbackScreenH;
        const measuredOverlap =
          kbScreenY > 0 && containerBottom > kbScreenY ? containerBottom - kbScreenY : 0;
        const effectiveOverlap = Math.max(measuredOverlap, reportedHeight + navInset);
        const target = Math.ceil(effectiveOverlap + openPadding);
        setAndroidExtraPadding(target);
        onShowRef.current?.(target);
      };

      const node = containerRef.current as any;
      if (node && typeof node.measureInWindow === 'function') {
        requestAnimationFrame(() => {
          try {
            node.measureInWindow((_x: number, y: number, _w: number, h: number) => {
              applyMeasured(y || 0, h || 0);
            });
          } catch {
            onShowRef.current?.(immediateEstimate);
          }
        });
      } else {
        onShowRef.current?.(immediateEstimate);
      }
    };

    const showSub = Keyboard.addListener('keyboardDidShow', handleAndroidKeyboard);
    const frameSub = Keyboard.addListener('keyboardDidChangeFrame', handleAndroidKeyboard);
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      keyboardVisibleRef.current = false;
      setKeyboardVisible(false);
      setAndroidExtraPadding(0);
    });

    return () => {
      showSub.remove();
      frameSub.remove();
      hideSub.remove();
    };
  }, [insets.bottom, openPadding]);

  const bottomPadding =
    Platform.OS === 'android'
      ? keyboardVisible
        ? Math.max(androidExtraPadding, openPadding)
        : Math.max(insets.bottom, closedMinPadding)
      : keyboardVisible
      ? openPadding
      : Math.max(insets.bottom, closedMinPadding);

  return {
    containerRef,
    onContainerLayout,
    keyboardVisible,
    bottomPadding,
  };
}
