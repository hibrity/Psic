// JS-side do módulo nativo. Devolve o módulo nativo ou null (adapter trata).
import { NativeModules } from 'react-native';
export default NativeModules.DroiteBlePeripheral ?? null;
