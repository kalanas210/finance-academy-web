/**
 * Every string on the marketing pages lives here so copy edits never require
 * touching a component. Sourced from "Site Content.docx".
 */

/**
 * The hero tells one story in four chapters: the same coaching, followed from
 * the school classroom all the way into a finance career. `stage` labels the
 * journey line under the headline; `tag` and `scope` fill the slide chip.
 */
export const heroSlides = [
  {
    stage: "School",
    image: "/images/hero-new.jpg",
    tag: "School Years 9 to 13",
    scope: "NCEA · HSC · VCE",
    title: "Strong foundations start",
    accent: "in the school classroom",
    copy: "Friendly one-to-one coaching in Commerce, Accounting, Economics and Business Studies for school students across New Zealand and Australia.",
  },
  {
    stage: "University",
    image: "/images/hero-university-new.jpg",
    tag: "University & Higher Education",
    scope: "BCom · BBus · MBA",
    title: "Master Commerce, Accounting & Finance",
    accent: "at university level",
    copy: "Subject-by-subject coaching mapped to your own degree, from first-year fundamentals through to final-year corporate finance.",
  },
  {
    stage: "Professional",
    image: "/images/hero-professional-new.jpg",
    tag: "Professional Qualification",
    scope: "CIMA Certificate to Strategic",
    title: "Earn your professional qualification",
    accent: "with an international finance leader",
    copy: "Complete CIMA preparation, from objective tests to full case study coaching, guided by 20+ years of real industry experience.",
  },
  {
    stage: "Career",
    image: "/images/hero-career-new.jpg",
    tag: "Career & Leadership",
    scope: "Mentoring by a finance executive",
    title: "Step into a global business career",
    accent: "with real confidence",
    copy: "Career mentoring, interview preparation and practical skills coaching from someone who has solved real business problems.",
  },
] as const;

export const heroChecklist = [
  "School Commerce & Accounting (NCEA · HSC · VCE)",
  "University Commerce Subjects",
  "CIMA Certificate to Strategic",
  "Case Study Preparation",
  "Accounting & Finance",
  "Economics",
  "Business Management",
  "Assignment & Research Guidance",
  "Career Mentoring",
] as const;

export const credentials = [
  "Fellow CPA Australia (FCPA)",
  "Fellow Chartered Management Accountant (FCMA)",
  "Chartered Global Management Accountant (CGMA)",
  "MBA (Distinction)",
  "International Finance Executive",
  "Corporate Sustainability Professional",
  "20+ Years Industry Experience",
] as const;

/**
 * What every family gets from the marketplace, not from any one teacher, for
 * the home page's trust band. Deliberately no headcount ("50+ teachers"):
 * with mock profiles still seeded for launch, a number here would be a claim
 * this build cannot back up yet.
 */
export const platformStats = [
  { value: 100, suffix: "%", label: "Teachers identity and safety checked before they go live" },
  { value: 4, suffix: "", label: "Regions served: NZ, Australia, Sri Lanka and worldwide" },
  { value: 4, suffix: "", label: "Stages covered: school, university, CIMA, career" },
  { value: 1, suffix: ":1", label: "Personalised one-to-one coaching" },
] as const;

/** Jayanath's own stats, for the founder bio on /about. */
export const stats = [
  { value: 20, suffix: "+", label: "Years of international finance leadership" },
  { value: 3, suffix: "", label: "Countries served: NZ, Australia and Sri Lanka" },
  { value: 4, suffix: "", label: "Stages covered: school, university, CIMA, career" },
  { value: 1, suffix: ":1", label: "Personalised one-to-one coaching" },
] as const;

/**
 * The home page's trust pillars: what every Lemon Learning teacher has to
 * clear before a family ever sees their profile. Mirrors the checks list on
 * /teachers so the promise reads the same wherever it is made.
 */
export const platformChecks = [
  "Identity confirmed before any profile goes live",
  "Qualifications on file for the subject they teach",
  "A safety check for their country: police vet, Working With Children Check, or clearance certificate",
  "Personalised one-to-one coaching, never a generic script",
  "Flexible scheduling across time zones",
  "Every teacher held to the same child-safety standard",
] as const;

export const whyChoose = [
  {
    icon: "user-round-cog",
    title: "Personalised Learning",
    copy: "Every lesson is customised to the student's level, syllabus and learning style.",
  },
  {
    icon: "briefcase-business",
    title: "Real Industry Experience",
    copy: "Learn from someone who has solved real business problems across multinational organisations.",
  },
  {
    icon: "calendar-clock",
    title: "Flexible Schedule",
    copy: "Evening and weekend sessions available across three time zones.",
  },
  {
    icon: "monitor-play",
    title: "Online Learning",
    copy: "Attend from anywhere, all sessions are delivered live and online.",
  },
  {
    icon: "globe-2",
    title: "International Perspective",
    copy: "Global accounting practice explained with practical, workplace-grounded examples.",
  },
  {
    icon: "compass",
    title: "Career Guidance",
    copy: "Beyond exams, mentoring that prepares you for your future finance career.",
  },
] as const;

export const learningInclusions = [
  "Concept Explanation",
  "Real Business Examples",
  "Practice Questions",
  "Exam Techniques",
  "Individual Feedback",
  "Progress Tracking",
  "Study Plans",
  "Homework Support",
  "Assignment Guidance",
] as const;

export const journey = [
  {
    step: "01",
    title: "Book a Discovery Session",
    copy: "A short introductory conversation about your subject, syllabus and goals.",
  },
  {
    step: "02",
    title: "Learning Assessment",
    copy: "We identify current understanding, gaps and the areas that need most support.",
  },
  {
    step: "03",
    title: "Personal Study Plan",
    copy: "A structured plan mapped to your university or CIMA examination timeline.",
  },
  {
    step: "04",
    title: "Weekly Coaching",
    copy: "Live one-to-one sessions with worked examples, practice and feedback.",
  },
  {
    step: "05",
    title: "Exam Preparation",
    copy: "Answer planning, time management, past questions and examination technique.",
  },
  {
    step: "06",
    title: "Academic Success",
    copy: "Stronger understanding, better answers and real confidence going into the exam.",
  },
] as const;

export const courseGroups = [
  {
    id: "school",
    label: "School Level",
    tagline: "Years 9 to 13 · NCEA · HSC · VCE · QCE",
    blurb:
      "Friendly, structured coaching for school students in New Zealand and Australia, building the commerce foundations that make university feel easy.",
    columns: [
      {
        heading: "New Zealand (NCEA)",
        items: [
          "Accounting, Levels 1 to 3",
          "Economics, Levels 1 to 3",
          "Business Studies, Levels 1 to 3",
          "Commerce, Years 9 & 10",
        ],
      },
      {
        heading: "Australia (HSC · VCE · QCE)",
        items: [
          "Accounting",
          "Economics",
          "Business Studies",
          "Commerce, Years 9 & 10",
        ],
      },
      {
        heading: "Study Skills & Exam Prep",
        items: [
          "Exam technique from Year 9 up",
          "Internal assessment support",
          "Homework help",
          "University pathway guidance",
        ],
      },
    ],
  },
  {
    id: "university",
    label: "University Commerce",
    tagline: "Bachelor of Commerce · Bachelor of Business · MBA",
    blurb:
      "Subject-by-subject coaching aligned to your university syllabus, assessment briefs and examination format.",
    columns: [
      {
        heading: "Core Subjects",
        items: [
          "Financial Accounting",
          "Management Accounting",
          "Economics",
          "Business Finance",
          "Corporate Finance",
        ],
      },
      {
        heading: "Advanced & Applied",
        items: ["Auditing", "Business Statistics", "Business Strategy", "Research Methods"],
      },
      {
        heading: "Academic Support",
        items: ["Assignments", "Exam Preparation", "Research Guidance", "Study Planning"],
      },
    ],
  },
  {
    id: "cima",
    label: "CIMA",
    tagline: "Certificate · Operational · Management · Strategic",
    blurb:
      "Complete CIMA coverage including objective tests and full case study preparation with examiner-style feedback.",
    columns: [
      {
        heading: "Certificate Level",
        items: [
          "Business Economics",
          "Management Accounting",
          "Financial Accounting",
          "Business Law",
        ],
      },
      {
        heading: "Operational & Management",
        items: ["E1 · P1 · F1", "Operational Case Study", "E2 · P2 · F2", "Management Case Study"],
      },
      {
        heading: "Strategic Level",
        items: ["E3 · P3 · F3", "Strategic Case Study", "Answer Structuring", "Time Management"],
      },
    ],
  },
  {
    id: "professional",
    label: "Professional Development",
    tagline: "For graduates and working professionals",
    blurb:
      "Practical skills coaching for students stepping into finance roles, built from two decades of executive experience.",
    columns: [
      {
        heading: "Career",
        items: ["Career Coaching", "Interview Preparation", "CV & Profile Review"],
      },
      {
        heading: "Technical",
        items: ["Corporate Finance Skills", "Financial Modelling", "Commercial Analysis"],
      },
      {
        heading: "Communication",
        items: ["Presentation Skills", "Business Writing", "Stakeholder Reporting"],
      },
    ],
  },
] as const;

export type Testimonial = {
  id: string;
  quote: string;
  body: string;
  name: string;
  role: string;
  country: "New Zealand" | "Australia" | "Sri Lanka";
  flag: string;
  initials: string;
  tags: string[];
};

export const testimonials: Testimonial[] = [
  {
    id: "t1",
    quote: "Complex topics became much easier to understand.",
    body: "Jayanath explains accounting and finance concepts in a practical and easy-to-understand way. His real-world examples helped me understand topics that I had previously found difficult. The sessions were well structured, supportive and focused on my individual learning needs.",
    name: "University Accounting Student",
    role: "Bachelor of Commerce",
    country: "New Zealand",
    flag: "/images/flags/new-zealand.png",
    initials: "NZ",
    tags: ["University", "Accounting"],
  },
  {
    id: "t2",
    quote: "The coaching gave me confidence for my CIMA exams.",
    body: "The one-to-one sessions helped me improve both my technical knowledge and exam technique. Jayanath identified the areas where I needed more support and created a clear study plan. His professional experience added practical value beyond the textbook.",
    name: "CIMA Student",
    role: "Management Level",
    country: "Australia",
    flag: "/images/flags/australia.png",
    initials: "AU",
    tags: ["CIMA", "Finance"],
  },
  {
    id: "t3",
    quote: "Very professional, patient and supportive.",
    body: "Jayanath is a patient and encouraging tutor who takes time to explain each topic clearly. He made sure I understood the concepts before moving forward. I especially appreciated the practice questions, feedback and revision support.",
    name: "Commerce Student",
    role: "Undergraduate",
    country: "Sri Lanka",
    flag: "/images/flags/sri-lanka.png",
    initials: "LK",
    tags: ["University", "Accounting"],
  },
  {
    id: "t4",
    quote: "Excellent support for assignments and exam preparation.",
    body: "The guidance I received helped me organise my ideas, understand the subject requirements and improve the quality of my academic work. The sessions also helped me prepare more effectively for examinations.",
    name: "Bachelor of Business Student",
    role: "Second Year",
    country: "New Zealand",
    flag: "/images/flags/new-zealand.png",
    initials: "NZ",
    tags: ["University", "Finance"],
  },
  {
    id: "t5",
    quote: "Learning from an experienced finance professional made a difference.",
    body: "The lessons included practical examples from real organisations, which made the subject more interesting and relevant. I gained a better understanding of how accounting and finance concepts are applied in the workplace.",
    name: "Finance Student",
    role: "Bachelor of Business",
    country: "Australia",
    flag: "/images/flags/australia.png",
    initials: "AU",
    tags: ["Finance", "University"],
  },
  {
    id: "t6",
    quote: "The case study preparation was highly valuable.",
    body: "The CIMA case study coaching helped me improve my answer structure, time management and ability to connect technical knowledge with the business scenario. The personalised feedback was especially useful.",
    name: "CIMA Case Study Student",
    role: "Strategic Level",
    country: "Sri Lanka",
    flag: "/images/flags/sri-lanka.png",
    initials: "LK",
    tags: ["CIMA", "Case Study"],
  },
  {
    id: "t7",
    quote: "My daughter finally enjoys accounting.",
    body: "The lessons are patient, well paced and matched to the NCEA syllabus. Homework gets explained rather than just corrected, and her internal assessment results improved within one term. As a parent, the regular progress updates are much appreciated.",
    name: "Parent of Year 12 Student",
    role: "NCEA Level 2 Accounting",
    country: "New Zealand",
    flag: "/images/flags/new-zealand.png",
    initials: "NZ",
    tags: ["School", "Accounting"],
  },
];

export const testimonialFilters = [
  "All",
  "School",
  "University",
  "CIMA",
  "Accounting",
  "Finance",
  "Case Study",
] as const;

export const successStories = [
  {
    title: "From Confusion to Confidence",
    challenge:
      "The student was struggling to understand management accounting concepts and lacked confidence in answering examination questions.",
    support:
      "We developed a personalised study plan covering key concepts, worked examples, practice questions and examination techniques.",
    result:
      "The student developed a stronger understanding of the subject, improved question-answering skills and approached the examination with greater confidence.",
  },
  {
    title: "Building Better Case Study Skills",
    challenge:
      "The student understood the technical content but found it difficult to apply knowledge effectively in a CIMA case study examination.",
    support:
      "Sessions focused on analysing the case organisation, identifying key business issues, structuring professional answers and managing examination time.",
    result:
      "The student improved the relevance, structure and commercial focus of their answers.",
  },
  {
    title: "Improving Academic Performance",
    challenge:
      "A university student needed support with financial accounting, assignment planning and examination preparation.",
    support:
      "We reviewed difficult concepts, created a study timetable and practised questions based on the student's university syllabus.",
    result:
      "The student became more organised, improved subject understanding and gained confidence in completing assessments.",
  },
] as const;

export const studentValues = [
  {
    title: "Personalised Attention",
    copy: "Every session is tailored to the student's syllabus, learning style and academic goals.",
  },
  {
    title: "Clear Explanations",
    copy: "Difficult concepts are explained using simple language, step-by-step methods and practical examples.",
  },
  {
    title: "Professional Experience",
    copy: "More than 20 years of international finance, accounting, operations and leadership experience.",
  },
  {
    title: "Practical Exam Support",
    copy: "Practice questions, answer planning, time management and examination techniques.",
  },
  {
    title: "Flexible Online Learning",
    copy: "Attend online from New Zealand, Australia, Sri Lanka and other locations.",
  },
] as const;

export const faqs = [
  {
    q: "Do you teach school students?",
    a: "Yes, school students from Year 9 upward are very welcome. Coaching covers NCEA Accounting, Economics and Business Studies in New Zealand, and HSC, VCE and QCE commerce subjects in Australia, always mapped to the school's own syllabus.",
  },
  {
    q: "Do you teach online?",
    a: "Yes. All sessions are conducted online over video, so you can attend from anywhere with a stable connection.",
  },
  {
    q: "Which countries do you teach?",
    a: "Students from New Zealand, Australia and Sri Lanka are welcome, session times are scheduled in your local time zone.",
  },
  {
    q: "Do you teach groups and individuals?",
    a: "Both. Personalised one-to-one coaching is the core offering, and small group sessions can be arranged on request.",
  },
  {
    q: "Can you help with assignments?",
    a: "Yes. Guidance covers understanding the brief, planning your structure, research direction and academic writing quality, always within academic integrity guidelines.",
  },
  {
    q: "Which universities do you support?",
    a: "Most universities offering Commerce, Accounting and Business programmes. Coaching is mapped directly to your own course outline and assessment format.",
  },
  {
    q: "Can you help with CIMA Case Study exams?",
    a: "Yes, complete preparation including pre-seen analysis, answer structuring, commercial focus, time management and examination technique.",
  },
] as const;

export const resources = [
  { title: "Free Study Notes", copy: "Concise summaries for core accounting and finance topics.", icon: "notebook-pen", status: "Available" },
  { title: "Exam Tips", copy: "Answer planning, timing and marker-focused technique.", icon: "target", status: "Available" },
  { title: "Accounting Articles", copy: "Practical explanations of standards and treatments.", icon: "file-text", status: "Available" },
  { title: "Business News", copy: "Current events framed for commerce students.", icon: "newspaper", status: "Available" },
  { title: "CIMA Insights", copy: "Level-by-level guidance and case study briefings.", icon: "graduation-cap", status: "Available" },
  { title: "Finance Career Advice", copy: "Routes into audit, FP&A, treasury and business partnering.", icon: "briefcase-business", status: "Available" },
  { title: "ESG & Sustainability", copy: "Corporate sustainability reporting explained simply.", icon: "leaf", status: "Available" },
  { title: "University Success Tips", copy: "Study systems that hold up through assessment season.", icon: "lightbulb", status: "Available" },
  { title: "Practice Questions", copy: "Question banks with worked solutions and feedback.", icon: "list-checks", status: "Available" },
  { title: "Downloadable Templates", copy: "Study planners, answer plans and revision trackers.", icon: "download", status: "Coming soon" },
  { title: "YouTube Lessons", copy: "Short recorded explanations of high-difficulty topics.", icon: "youtube", status: "Coming soon" },
] as const;

export const aboutParagraphs = [
  "I am an international finance professional with over two decades of experience in accounting, finance, business operations, sustainability, governance and corporate leadership.",
  "Throughout my career I have worked with multinational organisations across several countries while mentoring school, university and professional accounting students.",
  "My passion is helping students understand difficult concepts through practical business examples rather than memorising textbook theories.",
  "That belief is why I founded Lemon Learning: to bring the same standard of coaching to every subject we teach, delivered by a team of teachers who are checked and approved to the standard I would hold myself to.",
] as const;
