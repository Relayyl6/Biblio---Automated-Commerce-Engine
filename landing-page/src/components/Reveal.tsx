import React, { useEffect, useRef, useState } from 'react';

export type RevealDirection = 'up' | 'down' | 'left' | 'right' | 'none';

interface RevealProps {
  children: React.ReactNode;
  direction?: RevealDirection;
  delay?: number;
  duration?: number;
  distance?: number;
  scale?: number;
  blur?: boolean;
  className?: string;
  once?: boolean;
  /** Render immediately on mount (useful for above-the-fold hero elements) */
  immediate?: boolean;
}

/**
 * Crisp expo-out positional entrance animation (cubic-bezier(0.16, 1, 0.3, 1))
 * Elements snap cleanly from an intentional offset + subtle optical focus into their final slot.
 */
export const Reveal: React.FC<RevealProps> = ({
  children,
  direction = 'up',
  delay = 0,
  duration = 560,
  distance = 26,
  scale = 0.985,
  blur = true,
  className = '',
  once = true,
  immediate = false,
}) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      setIsVisible(true);
      return;
    }

    if (immediate) {
      const raf = requestAnimationFrame(() => {
        setIsVisible(true);
      });
      return () => cancelAnimationFrame(raf);
    }

    const node = ref.current;
    if (!node) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setIsVisible(true);
            if (once) observer.unobserve(entry.target);
          } else if (!once) {
            setIsVisible(false);
          }
        });
      },
      {
        threshold: 0.08,
        rootMargin: '0px 0px -24px 0px',
      }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [once, immediate]);

  const getInitialTransform = () => {
    const parts: string[] = [];
    if (direction === 'up') parts.push(`translate3d(0, ${distance}px, 0)`);
    else if (direction === 'down') parts.push(`translate3d(0, -${distance}px, 0)`);
    else if (direction === 'left') parts.push(`translate3d(-${distance}px, 0, 0)`);
    else if (direction === 'right') parts.push(`translate3d(${distance}px, 0, 0)`);
    if (scale !== 1) parts.push(`scale(${scale})`);
    return parts.length > 0 ? parts.join(' ') : 'none';
  };

  // Clamp long legacy durations so every reveal feels crisp and responsive
  const crispDuration = Math.min(duration, 620);

  const style: React.CSSProperties = {
    opacity: isVisible ? 1 : 0,
    transform: isVisible ? 'translate3d(0, 0, 0) scale(1)' : getInitialTransform(),
    filter: blur ? (isVisible ? 'blur(0px)' : 'blur(4px)') : undefined,
    transitionProperty: blur ? 'opacity, transform, filter' : 'opacity, transform',
    transitionDuration: `${crispDuration}ms`,
    transitionDelay: `${Math.min(delay, 260)}ms`,
    transitionTimingFunction: 'cubic-bezier(0.16, 1, 0.3, 1)',
    willChange: isVisible ? 'auto' : 'opacity, transform',
  };

  return (
    <div ref={ref} style={style} className={className}>
      {children}
    </div>
  );
};

export default Reveal;
