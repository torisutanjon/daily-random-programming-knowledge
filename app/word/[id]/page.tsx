import { notFound } from "next/navigation";
import WordView from "@/components/word/WordView";
import { currentWord } from "@/lib/domain/current";
import { currentDayKey } from "@/lib/domain/day";
import { sanitizeWord } from "@/lib/domain/sanitize";
import { createRepo, getDataDir, WORD_ID } from "@/lib/store/repo";

// Reads the data dir on every request.
export const dynamic = "force-dynamic";

export default async function WordPage({ params }: PageProps<"/word/[id]">) {
  const { id } = await params;
  if (!WORD_ID.test(id)) notFound();
  const repo = createRepo(getDataDir());
  const word = await repo.getWord(id);
  if (!word) notFound();
  const settings = await repo.getSettings();
  const current = currentWord(await repo.listWords(), currentDayKey(new Date(), settings.notifyTime));
  const from = word.id === current?.id ? "today" : "backlog";
  return <WordView key={id} word={sanitizeWord(word)} from={from} />;
}
