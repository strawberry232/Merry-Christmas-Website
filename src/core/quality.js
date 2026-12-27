export const qualityProfiles = {
  CINEMA: {
    pixelRatio: 2, samples: 4, reflection: [512, 288, 2],
    shadow: { size: 2048, normalBias: .008, bias: -.000075, radius: 1.65 },
    exposure: .99, bloom: { strength: .54, radius: .83, threshold: .67 },
  },
  FLOW: {
    pixelRatio: 1.5, samples: 2, reflection: [256, 144, 3],
    shadow: { size: 1024, normalBias: .012, bias: -.00010, radius: 1 },
    exposure: 1, bloom: { strength: .38, radius: .65, threshold: .90 },
  },
};
