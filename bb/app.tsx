// bb-plugin-red-letter — a "Red Letter" page in bb: the app (built from web/ by web/build-bb.ts, served by server.ts)
// in a frame, so its Solid UI and styles stay its own. bb's URL keeps the open doc:
// /plugins/red-letter/docs/<vault>/<path>.
import { useEffect, useRef } from "react";
import { definePluginApp, useBbNavigate } from "@get-bb/plugin-sdk/app";

const APP = "/api/v1/plugins/red-letter/http/app";

function RedLetter({ subPath }: { subPath: string }) {
  const navigate = useBbNavigate();
  const frame = useRef<HTMLIFrameElement>(null);
  const doc = subPath.split("/").map(decodeURIComponent).join("/");
  // the frame loads once, on the doc bb's URL named then; later ones are sent to it, so switching docs doesn't reload it
  const first = useRef(doc);
  const shown = useRef(doc);
  useEffect(() => {
    const opened = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== frame.current?.contentWindow || e.data?.type !== "red-letter:opened" || typeof e.data.doc !== "string") return;
      shown.current = e.data.doc;
      navigate.toPluginPanel("docs", { subPath: e.data.doc, replace: true });
    };
    addEventListener("message", opened);
    return () => removeEventListener("message", opened);
  }, [navigate]);
  useEffect(() => {
    if (doc && doc !== shown.current) frame.current?.contentWindow?.postMessage({ type: "red-letter:open", doc }, location.origin);
    shown.current = doc;
  }, [doc]);
  return <iframe ref={frame} title="Red Letter" src={`${APP}${first.current ? `?doc=${encodeURIComponent(first.current)}` : ""}`} style={{ width: "100%", height: "100%", border: 0, display: "block" }} />;
}

export default definePluginApp((app) => {
  app.slots.navPanel({ id: "red-letter", title: "Red Letter", icon: "MessageSquare", path: "docs", component: RedLetter });
});
