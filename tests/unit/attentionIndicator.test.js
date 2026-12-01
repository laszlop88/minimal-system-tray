// SPDX-License-Identifier: GPL-3.0-or-later

import {test} from 'node:test';
import assert from 'node:assert/strict';

import {attentionPresentation, indicatorName} from '../../src/core/attentionIndicator.js';

const NONE = {kind: 'none'};
const DOT = {kind: 'dot'};

test('Active and Passive show the normal icon and no badge, attention icon or not', () => {
    for (const status of ['Active', 'Passive']) {
        for (const attentionIconUsable of [true, false]) {
            assert.deepEqual(attentionPresentation({status, attentionIconUsable}),
                {icon: 'normal', badge: NONE}, `${status} ${attentionIconUsable}`);
        }
    }
});

test('NeedsAttention prefers a usable attention icon, without a dot', () => {
    assert.deepEqual(attentionPresentation({status: 'NeedsAttention', attentionIconUsable: true}),
        {icon: 'attention', badge: NONE});
});

test('NeedsAttention without a usable attention icon shows the normal icon and a dot', () => {
    assert.deepEqual(attentionPresentation({status: 'NeedsAttention', attentionIconUsable: false}),
        {icon: 'normal', badge: DOT});
});

test('a count replaces the dot: one badge per icon', () => {
    assert.deepEqual(attentionPresentation({status: 'NeedsAttention', attentionIconUsable: false, count: 3}),
        {icon: 'normal', badge: {kind: 'count', count: 3}});
    assert.deepEqual(attentionPresentation({status: 'NeedsAttention', attentionIconUsable: true, count: 12}),
        {icon: 'attention', badge: {kind: 'count', count: 12}});
});

test('a count is shown for any status', () => {
    for (const status of ['Active', 'Passive'])
        assert.deepEqual(attentionPresentation({status, attentionIconUsable: false, count: 1}).badge, {kind: 'count', count: 1});
});

test('zero, negative and non-integer counts are no count', () => {
    for (const count of [0, -1, 1.5, NaN, undefined, null, '3']) {
        assert.deepEqual(attentionPresentation({status: 'Active', attentionIconUsable: false, count}).badge, NONE, String(count));
        assert.deepEqual(attentionPresentation({status: 'NeedsAttention', attentionIconUsable: false, count}).badge, DOT, String(count));
    }
});

test('an unknown status is treated like Active', () => {
    assert.deepEqual(attentionPresentation({status: 'Weird', attentionIconUsable: true}), {icon: 'normal', badge: NONE});
});

test('indicator names for logs', () => {
    assert.equal(indicatorName({icon: 'normal', badge: NONE}), 'none');
    assert.equal(indicatorName({icon: 'attention', badge: NONE}), 'attention-icon');
    assert.equal(indicatorName({icon: 'normal', badge: DOT}), 'dot');
    assert.equal(indicatorName({icon: 'attention', badge: {kind: 'count', count: 2}}), 'count');
});
