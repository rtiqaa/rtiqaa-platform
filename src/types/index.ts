export type Language = 'ar' | 'en';

export interface NavItem {
  id: string;
  labelAr: string;
  labelEn: string;
  href: string;
}

export interface ProblemItem {
  id: string;
  titleAr: string;
  titleEn: string;
  descAr: string;
  descEn: string;
  icon: string;
  highlightAr: string;
  highlightEn: string;
}

export interface SolutionItem {
  id: string;
  titleAr: string;
  titleEn: string;
  taglineAr: string;
  taglineEn: string;
  descAr: string;
  descEn: string;
  icon: string;
  badgeAr: string;
  badgeEn: string;
  featuresAr: string[];
  featuresEn: string[];
}

export interface BeneficiaryItem {
  id: string;
  titleAr: string;
  titleEn: string;
  subtitleAr: string;
  subtitleEn: string;
  icon: string;
  benefitsAr: string[];
  benefitsEn: string[];
}

export interface FaqItem {
  id: string;
  questionAr: string;
  questionEn: string;
  answerAr: string;
  answerEn: string;
  categoryAr: string;
  categoryEn: string;
}

export interface ContactFormData {
  name: string;
  email: string;
  subject: string;
  organizationType: string;
  message: string;
}

export interface DemoFormData {
  name: string;
  email: string;
  institution: string;
  role: string;
  country: string;
  notes: string;
}
