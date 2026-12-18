import { Suspense } from 'react';
import { getMessages } from 'next-intl/server';
import { ToolPageShell } from '@/components/tools/tool-page-shell';
import { PlaygroundTool } from '@/components/playground/playground-tool';
import { resolvePlaygroundCopy, type PlaygroundCopy } from '@/lib/playground-copy';

export default async function PlaygroundPage() {
  // Only the Playground namespace is sent to the client tool (#781).
  const messages = await getMessages();
  const copy = resolvePlaygroundCopy(messages.playground as Partial<PlaygroundCopy> | undefined);

  return (
    <>
      <ToolPageShell title={copy.title} description={copy.description} docsHref="/docs/playground">
        <Suspense
          fallback={<p className="text-sm text-muted-foreground">{copy.loadingPlayground}</p>}
        >
          <PlaygroundTool copy={copy} />
        </Suspense>
      </ToolPageShell>
    </>
  );
}
