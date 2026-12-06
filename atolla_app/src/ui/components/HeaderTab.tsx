import Strings from 'atolla_app/src/Strings';
import { Component } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import { createReusableCallback } from 'valdi_core/src/utils/Callback';
import type { Label, Layout, View } from 'valdi_tsx/src/NativeTemplateElements';
import { type HeaderTab, HeaderTabs } from '../../models/App';
import { theme } from '../../theme';

interface LibraryHeaderViewModel {
	active: boolean;
	onTap: () => void;
	tab: HeaderTab;
}

export class LibraryHeaderTab extends Component<LibraryHeaderViewModel> {
	onRender() {
		<layout style={styles.tabWrap}>
			<view
				accessibilityId={`header-tab-${this.viewModel.tab.toLowerCase()}`}
				accessibilityLabel={`header-tab-${this.viewModel.tab.toLowerCase()}`}
				key={this.viewModel.tab}
				onTap={createReusableCallback(() => {
					this.viewModel.onTap();
				})}
				style={this.viewModel.active ? styles.headerActive : styles.header}
			>
				<label
					style={this.viewModel.active ? styles.activeTab : styles.nonActiveTab}
					value={this.getLabel(this.viewModel.tab)}
				/>
			</view>
		</layout>;
	}

	private getLabel = (tab: HeaderTab): string => {
		switch (tab) {
			case HeaderTabs.albums:
				return Strings.headerAlbums();
			case HeaderTabs.artists:
				return Strings.headerArtists();
			case HeaderTabs.genres:
				return Strings.headerGenres();
			case HeaderTabs.playlists:
				return Strings.headerPlaylists();
			default:
				return Strings.unknown();
		}
	};
}

const styles = {
	activeTab: new Style<Label>({
		...theme.text.headerTab,
		color: theme.colors.bg,
		textAlign: 'center',
	}),
	header: new Style<View>({
		alignItems: 'center',
		backgroundColor: theme.colors.bgFrosted,
		borderRadius: theme.radius.pill,
		flexGrow: 0,
		flexShrink: 0,
		justifyContent: 'center',
		minHeight: theme.scaleNav(25),
		minWidth: theme.scaleNav(72),
		paddingBottom: theme.scaleNav(6),
		paddingLeft: theme.scaleNav(12),
		paddingRight: theme.scaleNav(12),
		paddingTop: theme.scaleNav(6),
	}),
	headerActive: new Style<View>({
		alignItems: 'center',
		backgroundColor: theme.colors.active,
		borderRadius: theme.radius.pill,
		flexGrow: 0,
		flexShrink: 0,
		justifyContent: 'center',
		minHeight: theme.scaleNav(25),
		minWidth: theme.scaleNav(72),
		paddingBottom: theme.scaleNav(6),
		paddingLeft: theme.scaleNav(12),
		paddingRight: theme.scaleNav(12),
		paddingTop: theme.scaleNav(6),
	}),
	nonActiveTab: new Style<Label>({
		...theme.text.headerTab,
		color: theme.colors.grey,
		textAlign: 'center',
	}),
	tabWrap: new Style<Layout>({
		flexShrink: 0,
		marginRight: theme.scaleNav(4),
	}),
};
