import React, { useState } from 'react';
import { Navbar } from './components/Navbar';
import { Hero } from './components/Hero';
import { PartnerTicker } from './components/PartnerTicker';
import { BentoFeatures } from './components/BentoFeatures';
import { MetricsSection } from './components/MetricsSection';
import { AppFlowShowcase } from './components/AppFlowShowcase';
import { WhatsAppSimulator } from './components/WhatsAppSimulator';
import { HowItWorks } from './components/HowItWorks';
import { Faq } from './components/Faq';
import { Footer } from './components/Footer';
import { WaitlistModal } from './components/WaitlistModal';
import { ScrollPhoneJourney } from './components/ScrollPhoneJourney';

export const App: React.FC = () => {
  const [waitlistOpen, setWaitlistOpen] = useState(false);
  const [waitlistSeed, setWaitlistSeed] = useState('');

  const handleOpenWaitlist = (input?: string) => {
    if (input) setWaitlistSeed(input);
    setWaitlistOpen(true);
  };

  return (
    <div className="min-h-screen flex flex-col bg-paper-50 text-ink-950 font-sans antialiased selection:bg-ember-500 selection:text-white w-full min-w-full overflow-x-clip">
      {/* Floating Dark Frosted Glass Pill Header */}
      <Navbar onOpenWaitlist={() => handleOpenWaitlist()} />

      {/* Main Flow */}
      <main className="flex-1 w-full min-w-full overflow-x-clip">
        {/* Editorial Hero + Full-Width Unsplash Merchant Showcase */}
        <Hero onOpenWaitlist={(seed) => handleOpenWaitlist(seed)} />

        {/* Borderless Commerce Rails Strip */}
        <PartnerTicker />

        {/* Core Autonomous Features Bento */}
        <BentoFeatures onOpenWaitlist={() => handleOpenWaitlist()} />

        {/* Real Merchant Performance Metrics */}
        <MetricsSection />

        {/* Interactive Scroll-Driven 3D App Flow Walkthrough (Changing Screens Inside 3D Phone) */}
        <AppFlowShowcase onOpenWaitlist={() => handleOpenWaitlist()} />

        {/* Interactive In-WhatsApp AI Negotiator & Voice Note Simulator */}
        <WhatsAppSimulator />

        {/* How It Works Behind The Scenes */}
        <HowItWorks />

        {/* FAQ Section */}
        <Faq />
      </main>

      {/* Full-Viewport Ember-to-Black Editorial Footer */}
      <Footer onOpenWaitlist={(seed) => handleOpenWaitlist(seed)} />

      {/* Continuous Scroll-Choreographed 3D Phone (Hero -> Merchant Hand -> WhatsApp Simulator) */}
      <ScrollPhoneJourney onOpenWaitlist={() => handleOpenWaitlist()} />

      {/* Early Access Waitlist Modal (Zero Subscription Pricing) */}
      <WaitlistModal
        isOpen={waitlistOpen}
        initialValue={waitlistSeed}
        defaultPhone={waitlistSeed}
        onClose={() => setWaitlistOpen(false)}
      />
    </div>
  );
};

export default App;
