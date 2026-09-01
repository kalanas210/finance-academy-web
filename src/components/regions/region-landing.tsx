import { RegionHero } from "@/components/regions/region-hero";
import { RegionCurriculum } from "@/components/regions/region-curriculum";
import { WhyLemonLearning } from "@/components/home/why-lemon-learning";
import { CoursesTabs } from "@/components/home/courses-tabs";
import { LearningMethod } from "@/components/home/learning-method";
import { WhyChoose } from "@/components/home/why-choose";
import { Journey } from "@/components/home/journey";
import { TeachersPreview } from "@/components/home/teachers-preview";
import { PackagesPreview } from "@/components/home/packages-preview";
import { TestimonialsCarousel } from "@/components/home/testimonials-carousel";
import { FaqSection } from "@/components/home/faq-section";
import { CtaBand } from "@/components/home/cta-band";
import type { RegionId } from "@/lib/regions";

/**
 * One page, four variants.
 *
 * `/` and the four `/nz` `/au` `/lk` `/global` routes all render this. Only
 * the hero and the curriculum block differ; everything below is the same
 * story about the same coaching, so it is the same components rather than
 * four near-copies that drift apart.
 *
 * This is a server component, which is what keeps the four named routes
 * prerenderable. The client components it renders (the courses tabs, the
 * testimonials carousel) are prerendered too and hydrate in the browser as
 * usual.
 */
export function RegionLanding({ region }: { region: RegionId }) {
  return (
    <>
      <RegionHero region={region} />
      <WhyLemonLearning />
      <RegionCurriculum region={region} />
      <CoursesTabs />
      <LearningMethod />
      <WhyChoose />
      <Journey />
      <TeachersPreview />
      <PackagesPreview region={region} />
      <TestimonialsCarousel />
      <FaqSection />
      <CtaBand />
    </>
  );
}
