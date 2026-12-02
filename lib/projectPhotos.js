// Public photo captions describe what is visible, without names or inferred
// locations. Named projects only use photos that depict the relevant work.
const reviewed = {
  'education-support': [
    { file: 'education-classroom.webp', alt: 'Students in green uniforms gathered inside a classroom',
      caption: 'Students gathered in a Solomon Islands classroom.' },
  ],
  'water-shelter': [
    { file: 'water-tank-installed.webp', alt: 'A rainwater tank raised on a block platform beside a home',
      caption: 'A rainwater tank on a masonry base.' },
    { file: 'water-project-bathroom.webp', alt: 'A bathroom interior with a toilet and a louvered window',
      caption: 'A bathroom with a toilet and a window.' },
    { file: 'housing-construction.webp', alt: 'A crew laying concrete blocks beside a timber building',
      caption: 'A work crew lays concrete blocks.' },
    { file: 'tank-lift.jpg', alt: 'A crew carrying a large water tank up a hillside',
      caption: 'Moving a rainwater tank into place.' },
  ],
  cafe: [],
  farming: [],
  her: [],
};

function projectPhotos(project) {
  if (Object.hasOwn(reviewed, project.slug)) return reviewed[project.slug];
  return project.image ? [{ file: project.image, alt: '' }] : [];
}

module.exports = { projectPhotos };
