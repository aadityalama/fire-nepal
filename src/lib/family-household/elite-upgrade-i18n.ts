import type { LanguageCode } from "@/lib/i18n/homepage-translations";

export type EliteUpgradeCopy = {
  title: string;
  subtitle: string;
  description: string;
  benefits: string[];
  priceLabel: string;
  pricePeriod: string;
  primaryCta: string;
  secondaryCta: string;
  cardEyebrow: string;
  cardTitle: string;
  cardBody: string;
  cardCta: string;
  inviteNote: string;
};

const EN: EliteUpgradeCopy = {
  title: "Upgrade to Elite",
  subtitle: "Unlock Smart Family Reminders",
  description: "Manage your family’s financial responsibilities together with FIRE Nepal Elite.",
  benefits: [
    "Create your own Family Household.",
    "Invite family members.",
    "Share important financial reminders.",
    "Automatic bill and payment reminders.",
    "Manage family finances together.",
  ],
  priceLabel: "Elite membership",
  pricePeriod: "/ year",
  primaryCta: "Upgrade to Elite Now",
  secondaryCta: "Maybe Later",
  cardEyebrow: "Elite feature",
  cardTitle: "Smart Family Reminders",
  cardBody:
    "Create a Family Household, invite members, and share financial reminders with FIRE Nepal Elite. Invited members keep access without purchasing Elite.",
  cardCta: "Upgrade to Elite",
  inviteNote: "Already invited? Open shared reminders from your household — Elite is only required for household owners.",
};

const NP: EliteUpgradeCopy = {
  title: "Elite मा अपग्रेड गर्नुहोस्",
  subtitle: "Smart Family Reminders अनलक गर्नुहोस्",
  description: "FIRE Nepal Elite सँग आफ्नो परिवारको वित्तीय जिम्मेवारीहरू सँगै व्यवस्थापन गर्नुहोस्।",
  benefits: [
    "आफ्नो Family Household सिर्जना गर्नुहोस्।",
    "परिवारका सदस्यहरूलाई आमन्त्रण गर्नुहोस्।",
    "महत्त्वपूर्ण वित्तीय रिमाइन्डरहरू साझा गर्नुहोस्।",
    "स्वचालित बिल र भुक्तानी रिमाइन्डरहरू।",
    "परिवारको वित्त सँगै व्यवस्थापन गर्नुहोस्।",
  ],
  priceLabel: "Elite सदस्यता",
  pricePeriod: "/ वर्ष",
  primaryCta: "अहिले Elite मा अपग्रेड गर्नुहोस्",
  secondaryCta: "पछि गर्नेछु",
  cardEyebrow: "Elite सुविधा",
  cardTitle: "Smart Family Reminders",
  cardBody:
    "FIRE Nepal Elite सँग Family Household बनाउनुहोस्, सदस्य आमन्त्रण गर्नुहोस्, र वित्तीय रिमाइन्डर साझा गर्नुहोस्। आमन्त्रित सदस्यहरूलाई Elite किन्न आवश्यक छैन।",
  cardCta: "Elite मा अपग्रेड गर्नुहोस्",
  inviteNote:
    "पहिले नै आमन्त्रित हुनुहुन्छ? आफ्नो household बाट साझा रिमाइन्डर खोल्नुहोस् — Elite केवल household मालिकका लागि आवश्यक छ।",
};

export function getEliteUpgradeCopy(language: LanguageCode | string | null | undefined): EliteUpgradeCopy {
  if (language === "np") return NP;
  return EN;
}
