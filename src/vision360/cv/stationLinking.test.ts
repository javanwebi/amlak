import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { classifyStationLinkEvidence } from './stationLinking';

test('positive link requires distributed visual evidence and parallax', () => {
  const result = classifyStationLinkEvidence({ matchedFeatures: 42, inliers: 31, meanAngularErrorDeg: 1.1, parallaxScore: 0.24, spatialCoverage: 0.42 });
  assert.equal(result.decision, 'connected');
  assert.ok(result.confidence > 0.5);
});
test('IMU-only evidence remains uncertain', () => {
  const result = classifyStationLinkEvidence({ matchedFeatures: 12, inliers: 10, meanAngularErrorDeg: 0.8, parallaxScore: 0, spatialCoverage: 0.5 });
  assert.equal(result.decision, 'uncertain');
});
test('weak matching is not connected', () => {
  const result = classifyStationLinkEvidence({ matchedFeatures: 35, inliers: 3, meanAngularErrorDeg: 9, parallaxScore: 0.02, spatialCoverage: 0.08 });
  assert.equal(result.decision, 'disconnected');
});
