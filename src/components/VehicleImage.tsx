import { useState } from 'react';
import { Car } from 'lucide-react';
import demioImage from '../assets/images/car_mazda_demio_1796819600521.jpg';
import rav4Image from '../assets/images/car_toyota_rav4_1796819601101.jpg';
import hiaceImage from '../assets/images/car_toyota_hiace_van_1796819601488.jpg';
import landCruiserImage from '../assets/images/car_land_cruiser_safari_1796819601459.jpg';
import axioImage from '../assets/images/car_toyota_axio_1796819601141.jpg';

const localImageAliases: Record<string, string> = {
  '/img/demio.jpg': demioImage,
  '/img/car_mazda_demio_1796819600521.jpg': demioImage,
  '/img/car_toyota_rav4_1796819601101.jpg': rav4Image,
  '/img/car_toyota_hiace_van_1796819601488.jpg': hiaceImage,
  '/img/car_land_cruiser_safari_1796819601459.jpg': landCruiserImage,
  '/img/car_toyota_axio_1796819601141.jpg': axioImage,
};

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
      src={localImageAliases[src] ?? src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
