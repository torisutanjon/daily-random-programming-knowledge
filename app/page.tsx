import { currentDayKey } from "@/lib/domain/day";
import { defaultSettings } from "@/lib/domain/settings";
import { createRepo, getDataDir } from "@/lib/store/repo";
import TodayView, { type ExtraWord } from "@/components/word/TodayView";

export const dynamic = "force-dynamic";

export default async function Home(): Promise<React.JSX.Element> {
  let settings = defaultSettings();
  let extras: ExtraWord[] = [];
  try {
    const repo = createRepo(getDataDir());
    settings = await repo.getSettings();
    const dayKey = currentDayKey(new Date(), settings.notifyTime);
    extras = (await repo.listWords())
      .filter((w) => w.dayKey === dayKey && w.id !== dayKey)
      .sort((a, b) => Number(a.id.slice(11)) - Number(b.id.slice(11)))
      .map(({ id, term }) => ({ id, term })); // only id and term reach the client
  } catch (error) {
    console.error(error);
  }
  const dayKey = currentDayKey(new Date(), settings.notifyTime);
  return <TodayView key={dayKey} dayKey={dayKey} demo={settings.provider === "demo" || (settings.provider === "anthropic" && settings.apiKey === null)} extras={extras} />;
}
