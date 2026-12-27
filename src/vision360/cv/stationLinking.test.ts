import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { classifyStationLinkEvidence } from './stationLinking';
test('positive link requires distributed visual evidence and parallax',()=>{const r=classifyStationLinkEvidence({matchedFeatures:42,inliers:31,meanAngularErrorDeg:1.1,parallaxScore:.24,spatialCoverage:.42});assert.equal(r.decision,'connected');assert.ok(r.confidence>.5);});
test('IMU-only evidence remains uncertain',()=>{const r=classifyStationLinkEvidence({matchedFeatures:12,inliers:10,meanAngularErrorDeg:.8,parallaxScore:0,spatialCoverage:.5});assert.equal(r.decision,'uncertain');});
test('weak matching is not connected',()=>{const r=classifyStationLinkEvidence({matchedFeatures:35,inliers:3,meanAngularErrorDeg:9,parallaxScore:.02,spatialCoverage:.08});assert.equal(r.decision,'disconnected');});
