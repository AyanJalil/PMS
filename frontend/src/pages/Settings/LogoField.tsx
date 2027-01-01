import { useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { PhotoIcon, TrashIcon } from '@heroicons/react/24/outline';

// The shop logo on the bill. The chosen picture is shrunk in the browser (a
// till receipt prints it at most 60 x 20 mm), then kept as a data URL.

const MAX_W = 480;
const MAX_H = 160;
const MAX_BYTES = 280 * 1024; // the server takes up to 300 KB

const shrink = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, MAX_W / img.width, MAX_H / img.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      let out = canvas.toDataURL('image/png');
      if (out.length > MAX_BYTES) {
        // A photo-like picture: JPEG on white is much smaller.
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        out = canvas.toDataURL('image/jpeg', 0.85);
      }
      if (out.length > MAX_BYTES) reject(new Error('This picture is too large even after shrinking'));
      else resolve(out);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This file is not a picture that can be read'));
    };
    img.src = url;
  });

const LogoField = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const pick = async (file?: File) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      toast.error('Choose a PNG, JPEG or WebP picture');
      return;
    }
    setBusy(true);
    try {
      onChange(await shrink(file));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div>
      <label className="label">Logo</label>
      <div className="flex items-center gap-4 rounded-lg border border-dashed border-stroke p-3 dark:border-strokedark">
        <div className="flex h-16 w-32 shrink-0 items-center justify-center rounded bg-gray-2 dark:bg-meta-4">
          {value ? (
            <img src={value} alt="Shop logo" className="max-h-14 max-w-[7.5rem] object-contain" />
          ) : (
            <PhotoIcon className="h-7 w-7 text-bodydark2" />
          )}
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-outline py-1.5" onClick={() => input.current?.click()} disabled={busy}>
              {busy ? 'Reading…' : value ? 'Change logo' : 'Upload logo'}
            </button>
            {value && (
              <button type="button" className="btn-outline py-1.5 text-danger" onClick={() => onChange('')}>
                <TrashIcon className="h-4 w-4" /> Remove
              </button>
            )}
          </div>
          <p className="text-xs text-body">
            PNG, JPEG or WebP. Printed above the shop name, up to 60 × 20 mm. A black-and-white logo
            prints best on a till printer.
          </p>
        </div>
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          aria-label="Logo file"
          onChange={(e) => pick(e.target.files?.[0])}
        />
      </div>
    </div>
  );
};

export default LogoField;
