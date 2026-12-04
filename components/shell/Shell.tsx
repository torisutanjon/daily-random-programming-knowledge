import type { ShellData } from "@/lib/ui/shell";
import TitleBar from "@/components/shell/TitleBar";
import Nav from "@/components/shell/Nav";
import RightPanel from "@/components/shell/RightPanel";
import RefreshOnFocus from "@/components/shell/RefreshOnFocus";

export default function Shell({
  data,
  children,
}: {
  data: ShellData;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="h-screen flex flex-col bg-canvas overflow-hidden">
      <RefreshOnFocus />
      <TitleBar data={data} />
      <div className="flex-1 flex min-h-0">
        <Nav data={data} />
        <div className="relative flex-1 min-w-0 overflow-y-auto">
          <div className="min-h-full flex flex-col xl:flex-row">
            <main className="flex-1 min-w-0">{children}</main>
            <RightPanel data={data} />
          </div>
        </div>
      </div>
    </div>
  );
}
