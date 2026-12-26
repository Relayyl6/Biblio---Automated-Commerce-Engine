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

/**
 * Reliable keyboard inset hook for React Native transparent `<Modal>` bottom sheets
 * and centered dialogs on Android Edge-to-Edge and iOS.
 * Unlike `KeyboardAvoidingView` inside a Modal window, this measures the actual keyboard
 * overlap against the modal backdrop and never double-pads when the OS resizes the window.
 */
export function useModalKeyboardInset(visible: boolean, extraGap = 0) {
  const insets = useSafeAreaInsets();
  const backdropRef = useRef<View | null>(null);
  const closedHeightRef = useRef(0);
  const stableBottomInsetRef = useRef(0);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const kbVisibleRef = useRef(false);

  const [keyboardInset, setKeyboardInset] = useState(0);
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  useEffect(() => {
    if (!keyboardVisible && insets.bottom > 0) {
      stableBottomInsetRef.current = Math.max(stableBottomInsetRef.current, insets.bottom);
    }
  }, [insets.bottom, keyboardVisible]);

  useEffect(() => {
    if (!visible) {
      kbVisibleRef.current = false;
      setKeyboardVisible(false);
      setKeyboardInset(0);
      closedHeightRef.current = 0;
    }
  }, [visible]);

  const onBackdropLayout = useCallback((e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    if (!kbVisibleRef.current && h > 0) {
      closedHeightRef.current = Math.max(closedHeightRef.current, h);
    }
  }, []);

  useEffect(() => {
    if (!visible) return;

    const handleShow = (event: any) => {
      if (!visibleRef.current) return;
      const coords = event?.endCoordinates;
      const reportedHeight = Math.max(0, Number(coords?.height || 0));
      const kbScreenY = Number(coords?.screenY || 0);
      if (reportedHeight <= 0) return;

      kbVisibleRef.current = true;
      setKeyboardVisible(true);

      if (Platform.OS === 'ios') {
        setKeyboardInset(Math.ceil(reportedHeight + extraGap));
        return;
      }

      const navInset = Math.max(stableBottomInsetRef.current, insets.bottom);
      const screenH = Dimensions.get('screen').height;
      const screenDelta = kbScreenY > 0 && screenH > kbScreenY ? screenH - kbScreenY : 0;
      const fallbackOverlap = Math.max(screenDelta, reportedHeight + navInset);

      // Apply immediate lift so there is no blank delay frame behind the IME
      setKeyboardInset((prev) =>
        Math.abs(prev - (fallbackOverlap + extraGap)) > 2
          ? Math.ceil(fallbackOverlap + extraGap)
          : prev
      );

      const node = backdropRef.current as any;
      if (node && typeof node.measureInWindow === 'function') {
        requestAnimationFrame(() => {
          if (!visibleRef.current || !kbVisibleRef.current) return;
          try {
            node.measureInWindow((_x: number, y: number, _w: number, h: number) => {
              if (!visibleRef.current || !kbVisibleRef.current) return;
              // If the Modal window itself already resized for the IME, avoid double-padding.
              if (closedHeightRef.current > 0 && h > 0) {
                const shrink = closedHeightRef.current - h;
                if (shrink >= reportedHeight * 0.45) {
                  setKeyboardInset(extraGap);
                  return;
                }
              }
              const backdropBottom = h > 0 ? (y || 0) + h : screenH;
              const overlap =
                kbScreenY > 0 && backdropBottom > kbScreenY
                  ? backdropBottom - kbScreenY
                  : fallbackOverlap;
              setKeyboardInset(Math.ceil(Math.max(overlap, 0) + extraGap));
            });
          } catch {
            // Keep immediate estimate
          }
        });
      }
    };

    const handleHide = () => {
      kbVisibleRef.current = false;
      setKeyboardVisible(false);
      setKeyboardInset(0);
    };

    if (Platform.OS === 'ios') {
      const showSub = Keyboard.addListener('keyboardWillShow', handleShow);
      const hideSub = Keyboard.addListener('keyboardWillHide', handleHide);
      return () => {
        showSub.remove();
        hideSub.remove();
      };
    }

    const showSub = Keyboard.addListener('keyboardDidShow', handleShow);
    const frameSub = Keyboard.addListener('keyboardDidChangeFrame', handleShow);
    const hideSub = Keyboard.addListener('keyboardDidHide', handleHide);
    return () => {
      showSub.remove();
      frameSub.remove();
      hideSub.remove();
    };
  }, [visible, insets.bottom, extraGap]);

  return {
    backdropRef,
    onBackdropLayout,
    keyboardInset,
    keyboardVisible,
  };
}
