import React from 'react';
import { Smartphone, Sliders, Rocket } from 'lucide-react';
import { Reveal } from './Reveal';

export const HowItWorks: React.FC = () => {
  const steps = [
    {
      num: '01',
      title: 'Link Your WhatsApp',
      description:
        'Scan the QR code to pair your store in 20 seconds. Zero code, zero laptop required, personal chats stay untouched.',
      icon: Smartphone,
      detail: '20s QR pairing • Android & iOS',
    },
    {
      num: '02',
      title: 'Set Your Floor Margins',
      description:
        'Set the lowest price you accept per item and your Lagos delivery zones. Biblio defends your margin on every haggle.',
      icon: Sliders,
      detail: 'Strict profit guardrails • Custom fees',
    },
    {
      num: '03',
      title: 'Sell on Autopilot',
      description:
        'Biblio negotiates in Pidgin, verifies Paystack VAN escrow, summons Kwik riders, and sweeps funds to your bank.',
      icon: Rocket,
      detail: 'Zero fake alerts • Instant sweeps',
    },
  ];

  return (
    <section
      id="how-it-works"
      className="scroll-mt-24 py-16 sm:py-24 bg-paper-50 border-b border-ink-950/8 relative w-full max-w-[100vw] overflow-hidden"
    >
      <div className="max-w-6xl mx-auto px-5 sm:px-6">
        <Reveal direction="up" distance={22} duration={540} className="max-w-xl mb-10 sm:mb-16">
          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-ink-950 leading-[1.06] mb-2.5">
            Live in 3 minutes.
          </h2>
          <p className="text-ink-700 text-sm sm:text-base">
            Close deals and collect verified bank transfers around the clock.
          </p>
        </Reveal>

        {/* Clean, box-free 3-column editorial strip divided by single hairlines */}
        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-ink-950/10 border-t border-ink-950/10">
          {steps.map((item, idx) => {
            const Icon = item.icon;
            return (
              <Reveal
                key={item.num}
                direction="up"
                distance={24}
                delay={idx * 80}
                duration={540}
                className={`py-8 md:py-10 flex flex-col justify-between ${
                  idx === 0
                    ? 'md:pr-8'
                    : idx === 1
                    ? 'md:px-8'
                    : 'md:pl-8'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-6">
                    <span className="font-mono text-xs font-bold tracking-[0.16em] text-ember-600">
                      {item.num}
                    </span>
                    <Icon className="w-4 h-4 text-ink-400" />
                  </div>

                  <h3 className="text-xl font-extrabold tracking-tight text-ink-950 mb-2">
                    {item.title}
                  </h3>
                  <p className="text-ink-700 text-sm leading-relaxed mb-5">
                    {item.description}
                  </p>
                </div>

                <div className="pt-4 border-t border-ink-950/[0.06] text-[11px] font-mono text-settled-600 font-semibold">
                  {item.detail}
                </div>
              </Reveal>
            );
          })}
        </div>
      </div>
    </section>
  );
};
