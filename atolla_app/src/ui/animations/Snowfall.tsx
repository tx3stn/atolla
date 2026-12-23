import { makeAssetFromBytes } from 'valdi_core/src/Asset';
import { Component } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { ValdiRuntime } from 'valdi_core/src/ValdiRuntime';
import type { Asset } from 'valdi_tsx/src/Asset';
import type { AnimatedImage, View } from 'valdi_tsx/src/NativeTemplateElements';

declare const runtime: ValdiRuntime;

const animationPath = 'src/ui/animations/snowfall.json';

let animationAsset: Asset | undefined;

function getAnimationAsset(): Asset {
	if (!animationAsset) {
		const bytes = runtime.getModuleEntry('atolla_app', animationPath, false) as Uint8Array;
		animationAsset = makeAssetFromBytes(bytes);
	}
	return animationAsset;
}

export class Snowfall extends Component {
	onRender(): void {
		<view accessibilityNavigation='ignored' style={styles.root} touchEnabled={false}>
			<animatedimage
				advanceRate={1}
				loop={true}
				objectFit='cover'
				src={getAnimationAsset()}
				style={styles.animation}
			/>
		</view>;
	}
}

const styles = {
	animation: new Style<AnimatedImage>({
		height: '100%',
		width: '100%',
	}),
	root: new Style<View>({
		bottom: 0,
		left: 0,
		position: 'absolute',
		right: 0,
		top: 0,
	}),
};
