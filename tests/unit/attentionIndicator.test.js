// SPDX-License-Identifier: GPL-3.0-or-later

import {test} from 'node:test';
import assert from 'node:assert/strict';

import {attentionPresentation, indicatorName} from '../../src/core/attentionIndicator.js';

const NONE = {kind: 'none', reasons: []};
const dot = (...reasons) => ({kind: 'dot', reasons});

test('Active and Passive show the normal icon and no dot, attention icon or not', () => {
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
        {icon: 'normal', badge: dot('attention')});
});

test('an unseen notification shows the dot for every status and icon (FR-NDOT-01)', () => {
    for (const status of ['Active', 'Passive'])
        assert.deepEqual(attentionPresentation({status, attentionIconUsable: false, notificationDot: true}),
            {icon: 'normal', badge: dot('notification')});
    assert.deepEqual(attentionPresentation({status: 'NeedsAttention', attentionIconUsable: true, notificationDot: true}),
        {icon: 'attention', badge: dot('notification')});
});

test('attention and a notification still give one dot (FR-NDOT-05)', () => {
    assert.deepEqual(attentionPresentation({status: 'NeedsAttention', attentionIconUsable: false, notificationDot: true}),
        {icon: 'normal', badge: dot('attention', 'notification')});
});

test('only a literal true sets the notification dot', () => {
    for (const notificationDot of [false, undefined, null, 1, 'yes'])
        assert.deepEqual(attentionPresentation({status: 'Active', attentionIconUsable: false, notificationDot}).badge,
            NONE, String(notificationDot));
});

test('an unknown status is treated like Active', () => {
    assert.deepEqual(attentionPresentation({status: 'Weird', attentionIconUsable: true}), {icon: 'normal', badge: NONE});
});

test('indicator names for logs', () => {
    assert.equal(indicatorName({icon: 'normal', badge: NONE}), 'none');
    assert.equal(indicatorName({icon: 'attention', badge: NONE}), 'attention-icon');
    assert.equal(indicatorName({icon: 'normal', badge: dot('attention')}), 'dot');
    assert.equal(indicatorName({icon: 'attention', badge: dot('notification')}), 'attention-icon+dot');
});
