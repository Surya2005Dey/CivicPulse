"use client";

import { useState } from "react";
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } from "@/lib/constants";

const MAX_SIDE = 1280;

/** Shrinks a photo in the browser before upload. Re-encoding also drops its hidden metadata. */
async function shrink(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
  return blob ? new File([blob], "photo.jpg", { type: "image/jpeg" }) : file;
}

export function ImageInput({
  name = "media",
  label,
  allowVideo = false,
  required = false,
}: {
  name?: string;
  label: string;
  allowVideo?: boolean;
  required?: boolean;
}) {
  const [info, setInfo] = useState("");

  async function onChange(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return setInfo("");
    let ready = file;
    if (file.type.startsWith("image/")) {
      try {
        ready = await shrink(file);
        const transfer = new DataTransfer();
        transfer.items.add(ready);
        input.files = transfer.files;
      } catch {
        // Keep the original; the server still checks type and size.
      }
    }
    const limit = ready.type.startsWith("video/") ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
    if (ready.size > limit) {
      input.value = "";
      return setInfo(`That file is too large. The limit is ${limit / 1024 / 1024} MB.`);
    }
    setInfo(`${Math.ceil(ready.size / 1024)} KB ready to upload`);
  }

  return (
    <label className="block">
      <span className="label">{label}</span>
      <input
        type="file"
        name={name}
        accept={allowVideo ? "image/*,video/mp4,video/webm" : "image/*"}
        required={required}
        onChange={onChange}
        className="input"
      />
      {info && <span className="muted">{info}</span>}
    </label>
  );
}
