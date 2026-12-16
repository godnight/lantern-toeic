'use client';

import {createContext, type ComponentType} from 'react';
import type {Theme} from '@/lib/study-model';

// Public Web and curated distributions have their own media inventory.
export const TodayListeningSlot = createContext<ComponentType<{theme: Theme}> | null>(null);
