// Public pages whose wording comes from Site Content. The live site and the staff Preview both
// render through these functions, so a preview is exactly what publishing will show.
//
// `site` is lib/siteContent.js publishedSite() (or previewSite() for a draft). `preview`, when set,
// adds the "Preview, not published" banner and keeps the page out of search engines.
const content = require('../site-content');
const { listProjects, DETAIL_IMAGES } = require('./projects');
const { LOCATIONS, publishedImpact, fieldActivity, buildPillars } = require('./publicWork');
const { organizationJsonLd } = require('./seo');
const { orgDetails } = require('./siteContent');

// The pillars with any published wording and photos.
// Starts from the built-in pillars (site-content.js) and swaps in whatever staff have changed.
// A photo's description (alt text) goes with the photo, so a new photo never keeps the old one's.
function mergePillars(site) {
  return content.pillars.map((p) => {
    const d = site.pillars[p.key];
    if (!d) return p;
    return {
      ...p,
      text: d.text || p.text,
      image: d.image || p.image, alt: d.image ? d.image_alt || '' : p.alt,
      pageImage: d.page_image || p.pageImage, pageAlt: d.page_image ? d.page_image_alt || '' : p.pageAlt,
    };
  });
}

// A project from Site Content data (preview of an unpublished project or unpublished changes).
const projectFromData = (slug, d) => ({
  slug, name: d.name, kind: d.kind, pillar: d.pillar, summary: d.summary, body: d.body, image: d.image || 'hero.jpg',
  image_alt: d.image_alt, page_image: d.page_image, page_image_alt: d.page_image_alt, started: d.started,
  employees: d.employees, self_sustaining_pct: d.self_sustaining_pct, progress_note: d.progress_note,
});

// Render, then report success (res.render returns nothing; callers use `|| notFound(res)`).
const show = (res, view, locals) => { res.render(view, locals); return true; };

// Builds the page renderers around the database pool. Each renderer takes the response, the site
// content, and optionally a preview, and renders one page. Pages that look something up (a pillar,
// project, story or news post) return false when it doesn't exist, so the caller can show a 404.
module.exports = function publicRenderers({ pool }) {
  // The published projects. When previewing a project draft, that draft replaces the live copy
  // (or is added, if the project isn't published yet).
  async function projectsFor(preview) {
    let projects = await listProjects(pool);
    if (preview?.project) {
      const p = projectFromData(preview.project.slug, preview.project.data);
      projects = projects.some((x) => x.slug === p.slug) ? projects.map((x) => (x.slug === p.slug ? p : x)) : [...projects, p];
    }
    return projects;
  }

  // org and contact: the published "Contact & organization details" (footer, Organization Details, ...).
  // `base` holds the values every public page needs; each page adds its own on top.
  const base = (site, preview) => ({ pillars: mergePillars(site), site, preview: preview || null, noindex: Boolean(preview) || undefined, ...orgDetails(site) });

  // Projects, impact figures, and the pillars with their projects and figures, for the pages
  // that show the work. Projects and figures load at the same time (Promise.all).
  async function work(site, preview) {
    const pillarList = mergePillars(site);
    const [projects, stats] = await Promise.all([projectsFor(preview), publishedImpact(pool, site.results)]);
    return { projects, stats, workPillars: buildPillars(projects, stats, pillarList) };
  }

  // Each page below sets its title, the meta description search engines show, and sometimes
  // ogImage (the picture shown when the page is shared on social media).
  return {
    mergePillars,

    // Home page: pillars, field activity band, the 3 latest news posts, and the organization's
    // structured data for search engines (left out of previews).
    async home(res, site, preview) {
      const [{ workPillars }, activity] = await Promise.all([work(site, preview), fieldActivity(pool)]);
      return show(res, 'home', {
        ...base(site, preview), page: 'home', title: 'Solomon Rise & Care Association', workPillars, home: site.pages.home, activity,
        latestUpdates: site.updates.slice(0, 3),
        description: 'Solomon Rise & Care Association (SR&C) helps Solomon Islands families through education, clean water and safe shelter, and paid local jobs.',
        jsonLd: preview ? null : organizationJsonLd(res.locals.baseUrl, orgDetails(site)), ogImage: site.pages.home.hero_image,
      });
    },

    // About page, with the partner organizations.
    about(res, site, preview) {
      return show(res, 'about', {
        ...base(site, preview), page: 'about', title: 'About | SR&C', about: site.pages.about, partners: site.partners,
        description: 'Who we are: a non-profit charitable association in Honiara, Solomon Islands, working with about 115 local people on schooling, water, shelter and jobs.',
      });
    },

    // Our Founders page.
    founders(res, site, preview) {
      return show(res, 'founders', {
        ...base(site, preview), page: 'about', title: 'Our Founders | SR&C', founders: site.pages.founders, ogImage: site.pages.founders.intro_image,
        description: 'Corey and Janis Lindley founded and continue to fund Solomon Rise & Care Association after serving an 18-month mission in the Solomon Islands.',
      });
    },

    // Accountability page.
    accountability(res, site, preview) {
      return show(res, 'accountability', {
        ...base(site, preview), page: 'accountability', title: 'Accountability | SR&C', accountability: site.pages.accountability,
        description: 'How SR&C earns donor trust: field-verified results, a registered charity, giving history for partners, and governance documents on request.',
      });
    },

    // Our Work page: all three pillars and their projects.
    async ourWork(res, site, preview) {
      const { workPillars } = await work(site, preview);
      return show(res, 'businesses', {
        ...base(site, preview), page: 'work', title: 'Our Work | SR&C', workPillars,
        description: 'Explore education, basic human needs and job creation projects in the Solomon Islands.',
      });
    },

    // One pillar's page (Education, Basic Needs, Job Creation) with its projects and up to 3 stories.
    // Returns false when the pillar doesn't exist (the caller shows a 404).
    async pillar(res, site, key, preview) {
      if (!content.pillars.some((p) => p.key === key)) return false;
      const { workPillars } = await work(site, preview);
      const pillar = workPillars.find((p) => p.key === key);
      return show(res, 'pillar', {
        ...base(site, preview), page: 'work', title: `${pillar.label} | SR&C`, pillar,
        stories: site.stories.filter((s) => s.pillar === key).slice(0, 3),
        description: pillar.text, ogImage: pillar.image,
      });
    },

    // One project's page, with its pillar, map area, and up to 3 stories about it.
    async project(res, site, slug, preview) {
      const projects = await projectsFor(preview);
      const project = projects.find((p) => p.slug === slug);
      if (!project) return false;
      const pillar = mergePillars(site).find((p) => p.key === project.pillar);
      // The page photo: the one chosen in Site Content, else the original page photo, else the card photo.
      const detailImage = project.page_image ? { src: project.page_image, alt: project.page_image_alt || '' }
        : DETAIL_IMAGES[project.slug] || { src: project.image, alt: project.image_alt || '' };
      return show(res, 'business', {
        ...base(site, preview), page: 'work', title: `${project.name} | SR&C`, project, pillar, detailImage,
        location: LOCATIONS[project.slug], description: project.summary, ogImage: project.image,
        stories: site.stories.filter((s) => s.project === project.slug).slice(0, 3),
      });
    },

    // The list of all published stories.
    stories(res, site, preview) {
      return show(res, 'stories', {
        ...base(site, preview), page: 'stories', title: 'Stories | SR&C', stories: site.stories,
        noindex: Boolean(preview) || !site.stories.length || undefined, // an empty list is thin content: keep it out of search until a story is published
        description: 'Stories from families, students and workers SR&C works with in the Solomon Islands, shared with their consent.',
      });
    },

    // One story, plus up to 3 other stories to read next.
    story(res, site, slug, preview) {
      const story = site.stories.find((s) => s.slug === slug);
      if (!story) return false;
      return show(res, 'story', {
        ...base(site, preview), page: 'stories', title: `${story.title} | SR&C`, story,
        pillar: mergePillars(site).find((p) => p.key === story.pillar),
        more: site.stories.filter((s) => s.slug !== slug).slice(0, 3),
        description: story.summary, ogImage: story.photo || undefined,
      });
    },

    // The list of all published news posts (kept out of search engines while empty).
    news(res, site, preview) {
      return show(res, 'news', {
        ...base(site, preview), page: 'news', title: 'News & Updates | SR&C', updates: site.updates,
        noindex: Boolean(preview) || !site.updates.length || undefined,
        description: 'News from Solomon Rise & Care: projects finished, businesses opened, and what comes next.',
      });
    },

    // One news post, plus up to 3 other posts.
    newsItem(res, site, slug, preview) {
      const update = site.updates.find((u) => u.slug === slug);
      if (!update) return false;
      return show(res, 'news-item', {
        ...base(site, preview), page: 'news', title: `${update.title} | SR&C`, update,
        pillar: mergePillars(site).find((p) => p.key === update.pillar),
        more: site.updates.filter((u) => u.slug !== slug).slice(0, 3),
        description: update.summary, ogImage: update.image || undefined,
      });
    },
  };
};
