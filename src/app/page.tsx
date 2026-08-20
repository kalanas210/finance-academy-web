import { Hero } from "@/components/home/hero";
import { CredentialMarquee } from "@/components/home/credential-marquee";
import { WhyLearn } from "@/components/home/why-learn";
import { CoursesTabs } from "@/components/home/courses-tabs";
import { LearningMethod } from "@/components/home/learning-method";
import { WhyChoose } from "@/components/home/why-choose";
import { Journey } from "@/components/home/journey";
import { PackagesPreview } from "@/components/home/packages-preview";
import { TestimonialsCarousel } from "@/components/home/testimonials-carousel";
import { FaqSection } from "@/components/home/faq-section";
import { CtaBand } from "@/components/home/cta-band";

export default function HomePage() {
  return (
    <>
      <Hero />
      <CredentialMarquee />
      <WhyLearn />
      <CoursesTabs />
      <LearningMethod />
      <WhyChoose />
      <Journey />
      <PackagesPreview />
      <TestimonialsCarousel />
      <FaqSection />
      <CtaBand />
    </>
  );
}
