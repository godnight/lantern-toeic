import {PUBLIC_COURSE_EDITION} from './public-course-edition';

export const HAS_DISCOVERY_CONTENT = PUBLIC_COURSE_EDITION === null || PUBLIC_COURSE_EDITION.hasDiscoveryContent === true;
export function availableWorkspaceNav(nav:string):string {
 return nav === 'resources' && !HAS_DISCOVERY_CONTENT ? 'today' : nav;
}
