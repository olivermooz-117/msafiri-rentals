import { useState } from 'react';
import { Car } from 'lucide-react';

interface VehicleImageProps {
  src: string;
  alt: string;
  title: string;
  className?: string;
}

export function VehicleImage({ src, alt, title, className = '' }: VehicleImageProps) {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#F3F4F6] to-[#E5E7EB] text-[#4B5563] p-6 ${className}`}
      >
        <Car className="w-8 h-8 mb-2 text-[#047857]" />
        <span className="text-xs font-medium text-center">{title}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
