"use client";

import { useRef, useState } from "react";
import { Presentation } from "lucide-react";

import { useTranslation } from "@/hooks/use-translation";
import { ToolButton } from "./tool-button";

export function PresentationUpload({ onUpload }: { onUpload: (file: File) => Promise<void> }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  return <>
    <input ref={input} type="file" accept=".pdf,.pptx" hidden
      aria-label={t("presentations.add")}
      onChange={async (event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (!file || uploading) return;
        setUploading(true);
        try {
          await onUpload(file);
        } finally {
          setUploading(false);
        }
      }} />
    <ToolButton label={t("presentations.add")} icon={Presentation}
      onClick={() => input.current?.click()} isDisabled={uploading} />
  </>;
}
