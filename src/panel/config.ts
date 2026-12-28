/** Opens the lines of pluggie.yaml that wait for the panel's editing and actions, marked `#+`. */
export const withActions = (yaml: string): string => yaml.replace(/^( *)#\+ /gm, "$1");
