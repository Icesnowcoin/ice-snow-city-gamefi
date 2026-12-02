import MicropolisCityScene from '@/components/game/MicropolisCityScene';
import '@/first-store.css';

/** Independent local level: the existing ISC wallet/economy and sandbox city are untouched. */
export default function FirstStorePage() {
  return <main className="first-store-page">
    <MicropolisCityScene firstStore gameTime={2160} cityFunds={500} iscBalance={0} onInjectIsc={() => false} onFundsSnapshot={() => {}} />
  </main>;
}
